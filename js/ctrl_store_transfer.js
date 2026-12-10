// js/ctrl_store_transfer.js
(function () {
    let storeTransferQtyMap = {};
    let storeBalanceMap = {};
    let targetBalanceMap = {};

    function getTargetStation() {
        return (document.getElementById('storeTargetStationSelect')?.value || '門診藥局').trim();
    }

    function getCurrentOperator() {
        return {
            empId: (window.currentUser?.empId || '').trim(),
            name: (window.currentUser?.name || '').trim()
        };
    }

    async function loadStationBalancesForStoreTransfer() {
        const targetSt = getTargetStation();
        storeTransferQtyMap = {};
        storeBalanceMap = {};
        targetBalanceMap = {};

        try {
            const [storeRes, targetRes] = await Promise.all([
                API.get('getCtrlRealtimeBalances', { station: '藥品管理組' }).catch(() => null),
                API.get('getCtrlRealtimeBalances', { station: targetSt }).catch(() => null)
            ]);
            storeBalanceMap = storeRes?.balances || {};
            targetBalanceMap = targetRes?.balances || {};
        } catch (_) {}
    }

    function renderStoreTransferTable() {
        const tbody = document.getElementById('storeTransferTableBody');
        if (!tbody) return;

        const targetSt = getTargetStation();
        const drugs = (window.ctrlDrugDB || []).filter(d => d.status === '可用' || d.status === '啟用');

        if (!drugs.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-muted py-4">尚無啟用之管制藥品項</td></tr>';
            return;
        }

        tbody.innerHTML = drugs.map(d => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            const storeBal = Number(storeBalanceMap[invUpper] ?? 0);
            const curTargetBal = Number(targetBalanceMap[invUpper] ?? 0);
            const inputQty = Math.max(0, parseInt(storeTransferQtyMap[invUpper] ?? 0, 10) || 0);
            const afterTargetBal = curTargetBal + inputQty;

            return `
                <tr>
                    <td class="font-monospace fw-bold">${API.escapeHtml(inv)}</td>
                    <td class="font-monospace">${API.escapeHtml(d.price_code || '-')}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(d.drug_name || '')}</td>
                    <td class="fw-bold text-secondary">${storeBal}</td>
                    <td class="fw-bold text-primary">${curTargetBal}</td>
                    <td>
                        <input type="number" min="0" class="form-control form-control-sm text-center store-transfer-qty-input"
                            style="width:92px;margin:0 auto;"
                            data-inv="${API.escapeHtml(invUpper)}"
                            value="${inputQty || ''}"
                            placeholder="0">
                    </td>
                    <td class="fw-bold ${inputQty > 0 ? 'text-success' : 'text-dark'}" id="storeAfterBal_${API.escapeHtml(invUpper)}">
                        ${afterTargetBal}
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.store-transfer-qty-input').forEach(inp => {
            inp.addEventListener('input', () => {
                const invKey = (inp.getAttribute('data-inv') || '').toUpperCase();
                const val = Math.max(0, parseInt(inp.value, 10) || 0);
                storeTransferQtyMap[invKey] = val;
                const curTargetBal = Number(targetBalanceMap[invKey] ?? 0);
                const cell = document.getElementById(`storeAfterBal_${invKey}`);
                if (cell) {
                    cell.textContent = String(curTargetBal + val);
                    cell.className = `fw-bold ${val > 0 ? 'text-success' : 'text-dark'}`;
                }
            });
        });

        void targetSt;
    }

    async function submitBatchTransfer() {
        const targetStation = getTargetStation();
        const op = getCurrentOperator();
        const drugs = (window.ctrlDrugDB || []).filter(d => d.status === '可用' || d.status === '啟用');

        const items = drugs
            .map(d => {
                const invUpper = String(d.inv_code || '').trim().toUpperCase();
                const qty = Math.max(0, parseInt(storeTransferQtyMap[invUpper] ?? 0, 10) || 0);
                return {
                    inv_code: d.inv_code,
                    price_code: d.price_code || '',
                    drug_name: d.drug_name || '',
                    quantity: qty,
                    remark: `藥庫調撥至${targetStation}`
                };
            })
            .filter(it => it.inv_code && it.quantity > 0);

        if (!items.length) {
            await Swal.fire('尚未輸入數量', '請至少輸入一項管制藥的調撥數量', 'warning');
            return;
        }

        Swal.fire({
            title: '批次調撥寫入中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            await API.post('batchTransferCtrlFromStore', {
                target_station: targetStation,
                operator_id: op.empId,
                operator_name: op.name,
                items
            });
            await loadStationBalancesForStoreTransfer();
            renderStoreTransferTable();
            await Swal.fire({
                icon: 'success',
                title: `已完成調撥至${targetStation}`,
                timer: 1400,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('調撥失敗', err.message || '批次調撥失敗', 'error');
        }
    }

    window.initCtrlStoreTransferView = async function () {
        await loadStationBalancesForStoreTransfer();
        renderStoreTransferTable();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('storeTargetStationSelect')?.addEventListener('change', async () => {
            await loadStationBalancesForStoreTransfer();
            renderStoreTransferTable();
        });
        document.getElementById('storeSubmitBatchTransferBtn')?.addEventListener('click', submitBatchTransfer);
    });
})();
