// js/ctrl_realtime_balance.js
(function () {
    function getCurrentStation() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function normalizeUpperKeyMap(rawObj) {
        const out = {};
        if (!rawObj || typeof rawObj !== 'object') return out;
        Object.entries(rawObj).forEach(([k, v]) => {
            const key = String(k || '').trim().toUpperCase();
            if (key) out[key] = Number(v ?? 0);
        });
        return out;
    }

    function getActiveCtrlDrugs() {
        const source = Array.isArray(window.ctrlDrugDB) && window.ctrlDrugDB.length
            ? window.ctrlDrugDB
            : (window.allCtrlDrugsDB || []);
        return source.filter(d => d && (d.status === '可用' || d.status === '啟用'));
    }

    window.openCtrlRealtimeBalanceModal = async function (mode = 'dispense') {
        const station = getCurrentStation();
        if (!station) {
            await Swal.fire('缺少單位資訊', '無法取得目前登入單位', 'warning');
            return;
        }

        if (typeof Swal !== 'undefined') {
            Swal.fire({
                title: '查詢即時結存中...',
                text: `單位：${station}`,
                allowOutsideClick: false,
                allowEscapeKey: false,
                didOpen: () => Swal.showLoading()
            });
        }

        let payload = null;
        try {
            payload = await API.get('getCtrlRealtimeBalances', { station });
        } catch (err) {
            await Swal.fire('查詢失敗', err.message || '無法取得即時結存量', 'error');
            return;
        }

        const balMap = normalizeUpperKeyMap(payload?.balances);
        const statsMap = payload?.period_stats && typeof payload.period_stats === 'object'
            ? payload.period_stats
            : {};
        const periodStart = String(payload?.period_start || '').trim();
        const drugs = getActiveCtrlDrugs();

        const buildRowsHtml = (keyword = '') => {
            const q = String(keyword || '').trim().toUpperCase();
            const rows = drugs.filter(d => {
                if (!q) return true;
                return (
                    String(d.inv_code || '').toUpperCase().includes(q) ||
                    String(d.price_code || '').toUpperCase().includes(q) ||
                    String(d.drug_name || '').toUpperCase().includes(q)
                );
            });

            if (!rows.length) {
                return '<tr><td colspan="5" class="text-muted py-3">查無符合的管制藥品項</td></tr>';
            }

            return rows.map(d => {
                const inv = String(d.inv_code || '').trim();
                const invUpper = inv.toUpperCase();
                const bal = Number(balMap[invUpper] ?? 0);
                const st = statsMap[invUpper] || { transfer_qty: 0, dispense_qty: 0, return_qty: 0 };
                const netShift = Number(st.transfer_qty || 0) - Number(st.dispense_qty || 0) + Number(st.return_qty || 0);
                const netText = netShift > 0 ? `+${netShift}` : `${netShift}`;
                const balCls = bal < 0 ? 'text-danger' : (bal > 0 ? 'text-primary' : 'text-secondary');

                return `
                    <tr>
                        <td class="font-monospace fw-bold">${API.escapeHtml(inv)}</td>
                        <td class="font-monospace small">${API.escapeHtml(d.price_code || '-')}</td>
                        <td class="text-start fw-bold">${API.escapeHtml(d.drug_name || '')}</td>
                        <td class="small text-muted">${API.escapeHtml(netText)}</td>
                        <td class="fw-bold fs-6 ${balCls}">${bal}</td>
                    </tr>
                `;
            }).join('');
        };

        const modeLabel = mode === 'return' ? '1-3級管藥退藥' : '1-3級管藥調劑';

        await Swal.fire({
            title: `📊 即時結存量（${API.escapeHtml(station)}）`,
            html: `
                <div class="text-start">
                    <div class="d-flex flex-wrap justify-content-between align-items-center small text-muted mb-2 gap-1">
                        <span>作業分頁：<strong>${API.escapeHtml(modeLabel)}</strong></span>
                        ${periodStart ? `<span class="font-monospace">起算基準：${API.escapeHtml(periodStart)}</span>` : ''}
                    </div>
                    <input type="text" id="swalCtrlRealtimeBalSearch" class="form-control form-control-sm mb-2" placeholder="篩選藥品代碼、批價代碼或藥名..." autocomplete="off">
                    <div class="table-responsive border rounded" style="max-height: 380px; overflow-y: auto;">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 small">
                            <thead class="table-danger sticky-top">
                                <tr>
                                    <th style="width:15%;">藥品代碼</th>
                                    <th style="width:15%;">批價代碼</th>
                                    <th class="text-start">管制藥品名稱</th>
                                    <th style="width:15%;">基準起淨異動</th>
                                    <th style="width:15%;">即時結存</th>
                                </tr>
                            </thead>
                            <tbody id="swalCtrlRealtimeBalTbody">${buildRowsHtml('')}</tbody>
                        </table>
                    </div>
                </div>
            `,
            width: '720px',
            confirmButtonText: '關閉',
            didOpen: () => {
                const inp = document.getElementById('swalCtrlRealtimeBalSearch');
                const tbody = document.getElementById('swalCtrlRealtimeBalTbody');
                inp?.addEventListener('input', () => {
                    if (tbody) tbody.innerHTML = buildRowsHtml(inp.value);
                });
                setTimeout(() => inp?.focus(), 60);
            }
        });
    };
})();
```[cite: 10, 11, 13]

---

### 2. `index.html` 引入方式

在 `index.html` 最下方的 `<script>` 區塊中（建議放在 `js/ctrl_drug.js` 與 `js/ctrl_return.js` 之後），加上這一行即可啟用：

```html
<script src="js/ctrl_realtime_balance.js"></script>
```[cite: 11]

*Verification:* 新增 `js/ctrl_realtime_balance.js` 並在 `index.html` 引入後按 `Ctrl + F5` 重新整理，點選調劑或退藥分頁的「📊 查看目前即時結存量」即可查詢並顯示即時結存彈窗[cite: 11, 13]。

<FollowUp label="這一步完成後，接下來你想進行哪一個階段或模組的確認？" query="即時結存彈窗已完成，接下來我想確認其他模組或測試項目。"/>
