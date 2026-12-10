// js/ctrl_store_transfer.js
(function () {
    let storeDraftQtyMap = {};
    let storeCurrentStatsCache = [];

    function getCurrentStation() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '門診藥局').trim();
    }

    window.openCtrlRealtimeBalanceModal = async function (mode = 'dispense') {
        const station = getCurrentStation();
        Swal.fire({
            title: '載入即時結存中...',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            const data = await API.get('getCtrlRealtimeBalances', { station });
            const balMap = data?.balances || {};
            const prevMap = data?.prev_balances || {};
            const statMap = data?.period_stats || {};
            const drugs = window.ctrlDrugDB || [];

            const isStore = station === '藥品管理組';

            const rowsHtml = drugs.map(d => {
                const key = (d.inv_code || '').toUpperCase();
                const prevQty = Number(prevMap[key] ?? 0);
                const st = statMap[key] || { transfer_qty: 0, dispense_qty: 0, return_qty: 0 };
                const transferVal = isStore
                    ? Number(st.transfer_qty || 0)
                    : Number(st.transfer_qty || 0);
                const dispenseVal = Number(st.dispense_qty || 0);
                const returnVal = Number(st.return_qty || 0);
                const nowBal = Number(balMap[key] ?? 0);

                return `
                    <tr>
                        <td class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</td>
                        <td class="text-start">${API.escapeHtml(d.drug_name)}</td>
                        <td>${isStore ? '-' : prevQty}</td>
                        <td class="${transferVal < 0 ? 'text-danger fw-bold' : 'text-primary fw-bold'}">${transferVal > 0 && !isStore ? '+' + transferVal : transferVal}</td>
                        <td>${isStore ? '-' : dispenseVal}</td>
                        <td>${isStore ? '-' : returnVal}</td>
                        <td class="fw-bold ${isStore ? 'text-secondary' : (nowBal < 0 ? 'text-danger' : 'text-success')}">${isStore ? '依報表累計' : nowBal}</td>
                    </tr>
                `;
            }).join('') || '<tr><td colspan="7" class="text-muted py-3">尚無管制藥品資料</td></tr>';

            await Swal.fire({
                title: `📊 ${API.escapeHtml(station)} 目前即時結存量`,
                width: '860px',
                html: `
                    <div class="text-start small text-muted mb-2">
                        統計基準起點（最新已完成交接班）：<span class="font-monospace">${API.escapeHtml(data?.period_start || '-')}</span>
                    </div>
                    <div class="table-responsive" style="max-height: 420px; overflow-y: auto;">
                        <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0">
                            <thead class="table-dark">
                                <tr>
                                    <th>藥品代碼</th>
                                    <th>藥品名稱</th>
                                    <th>前班結存量</th>
                                    <th>調撥量</th>
                                    <th>調劑量</th>
                                    <th>退藥量</th>
                                    <th>即時結存量</th>
                                </tr>
                            </thead>
                            <tbody>${rowsHtml}</tbody>
                        </table>
                    </div>
                `,
                confirmButtonText: '關閉'
            });
        } catch (err) {
            await Swal.fire('查詢失敗', err.message || '無法取得即時結存量', 'error');
        }
    };

    async function loadStoreTargetStationTable() {
        const targetSel = document.getElementById('storeTargetStationSelect');
        const tbody = document.getElementById('storeTransferTableBody');
        if (!targetSel || !tbody) return;

        const targetStation = targetSel.value || '門診藥局';
        const data = await API.get('getCtrlRealtimeBalances', { station: targetStation });
        const balMap = data?.balances || {};
        const prevMap = data?.prev_balances || {};
        const statMap = data?.period_stats || {};
        const drugs = window.ctrlDrugDB || [];

        storeCurrentStatsCache = drugs.map(d => {
            const key = (d.inv_code || '').toUpperCase();
            const prevQty = Number(prevMap[key] ?? 0);
            const st = statMap[key] || { transfer_qty: 0, dispense_qty: 0, return_qty: 0 };
            const curBal = Number(balMap[key] ?? 0);
            const draftQty = Math.max(0, parseInt(storeDraftQtyMap[`${targetStation}__${key}`] || 0, 10) || 0);
            return {
                inv_code: d.inv_code,
                price_code: d.price_code || '',
                drug_name: d.drug_name || '',
                prevQty,
                dispenseQty: Number(st.dispense_qty || 0),
                returnQty: Number(st.return_qty || 0),
                curBal,
                draftQty
            };
        });

        renderStoreTransferRows();
    }

    function renderStoreTransferRows() {
        const targetSel = document.getElementById('storeTargetStationSelect');
        const tbody = document.getElementById('storeTransferTableBody');
        if (!targetSel || !tbody) return;
        const targetStation = targetSel.value || '門診藥局';

        tbody.innerHTML = storeCurrentStatsCache.map((r, idx) => {
            const previewBal = r.curBal + r.draftQty;
            return `
                <tr>
                    <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code)}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(r.drug_name)}</td>
                    <td>${r.prevQty}</td>
                    <td class="text-danger fw-bold">${r.dispenseQty}</td>
                    <td class="text-success fw-bold">${r.returnQty}</td>
                    <td class="fw-bold text-primary">${r.curBal}</td>
                    <td>
                        <input type="number" min="0" class="form-control form-control-sm text-center store-draft-input"
                            style="width:86px;margin:0 auto;" data-idx="${idx}" value="${r.draftQty || ''}" placeholder="0">
                    </td>
                    <td class="fw-bold ${previewBal < 0 ? 'text-danger' : 'text-success'}" id="storePreviewCell_${idx}">
                        ${previewBal}
                    </td>
                </tr>
            `;
        }).join('') || '<tr><td colspan="8" class="text-muted py-4">尚無管制藥品資料</td></tr>';

        tbody.querySelectorAll('.store-draft-input').forEach(inp => {
            inp.addEventListener('input', () => {
                const idx = parseInt(inp.getAttribute('data-idx'), 10);
                const row = storeCurrentStatsCache[idx];
                if (!row) return;
                const val = Math.max(0, parseInt(inp.value, 10) || 0);
                row.draftQty = val;
                storeDraftQtyMap[`${targetStation}__${(row.inv_code || '').toUpperCase()}`] = val;
                const cell = document.getElementById(`storePreviewCell_${idx}`);
                if (cell) {
                    const nextP = row.curBal + val;
                    cell.textContent = String(nextP);
                    cell.className = `fw-bold ${nextP < 0 ? 'text-danger' : 'text-success'}`;
                }
            });
        });
    }

    async function submitBatchStoreTransfer() {
        if (!window.currentUser?.canManageSap) {
            await Swal.fire('權限不足', '僅具藥庫 SAP 權限者可執行藥庫調撥管制藥', 'error');
            return;
        }
        const targetStation = document.getElementById('storeTargetStationSelect')?.value || '門診藥局';
        const items = storeCurrentStatsCache
            .filter(r => Number(r.draftQty || 0) > 0)
            .map(r => ({
                inv_code: r.inv_code,
                price_code: r.price_code,
                drug_name: r.drug_name,
                quantity: Number(r.draftQty)
            }));

        if (!items.length) {
            await Swal.fire('尚未輸入數量', '請至少在一項藥品輸入大於 0 的調撥數量', 'warning');
            return;
        }

        Swal.fire({
            title: '建立藥庫調撥紀錄中...',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            await API.post('batchTransferCtrlFromStore', {
                target_station: targetStation,
                items,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });

            items.forEach(it => {
                delete storeDraftQtyMap[`${targetStation}__${(it.inv_code || '').toUpperCase()}`];
            });

            await loadStoreTargetStationTable();
            await Swal.fire({
                icon: 'success',
                title: `已完成 ${items.length} 項調撥（藥品管理組 ➔ ${targetStation}）`,
                timer: 1400,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('調撥失敗', err.message || '批次調撥失敗', 'error');
        }
    }

    window.initCtrlStoreTransferView = async function () {
        if (!window.currentUser?.canManageSap) {
            window.switchTab?.('transfer');
            return;
        }
        const sel = document.getElementById('storeTargetStationSelect');
        if (sel && sel.dataset.bound !== '1') {
            sel.dataset.bound = '1';
            sel.addEventListener('change', loadStoreTargetStationTable);
        }
        const btn = document.getElementById('storeSubmitBatchTransferBtn');
        if (btn && btn.dataset.bound !== '1') {
            btn.dataset.bound = '1';
            btn.addEventListener('click', submitBatchStoreTransfer);
        }
        await loadStoreTargetStationTable();
    };
})();
