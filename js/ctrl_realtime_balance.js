// js/ctrl_realtime_balance.js
(function () {
    let isFetchingRealtimeBalance = false;

    function toSafeNumber(val, fallback = 0) {
        const n = Number(val);
        return Number.isFinite(n) ? n : fallback;
    }

    function getTaipeiTodayStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function nowTaipeiStr() {
        return new Date(Date.now() + 8 * 3600 * 1000)
            .toISOString()
            .replace('T', ' ')
            .substring(0, 19);
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
        const s = String(raw).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
            const d = new Date(s);
            if (!isNaN(d.getTime())) {
                return new Date(d.getTime() + 8 * 3600 * 1000)
                    .toISOString()
                    .replace('T', ' ')
                    .substring(0, 19);
            }
        }
        return s.replace('T', ' ').substring(0, 19);
    }

    function getCurrentStation() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function getActiveCtrlDrugs() {
        const source = Array.isArray(window.ctrlDrugDB) && window.ctrlDrugDB.length
            ? window.ctrlDrugDB
            : (window.allCtrlDrugsDB || []);
        return source.filter(d => d && (d.status === '可用' || d.status === '啟用'));
    }

    function calcSignedDeltaForStation(tx, station) {
        const cat = String(tx?.record_category || '').trim();
        const rawQ = toSafeNumber(tx?.quantity, 0);
        const absQ = Math.abs(rawQ);

        if (cat === '調撥') {
            const outDept = String(tx?.out_dept || '').trim();
            const inDept = String(tx?.in_dept || '').trim();
            if (inDept === station && outDept !== station) return absQ;
            if (outDept === station && inDept !== station) return -absQ;
            return 0;
        }

        if (cat === '調劑') {
            return rawQ;
        }

        return 0;
    }

    function isStationCtrlTx(tx, station) {
        if (!tx || tx.record_status === '已作廢') return false;
        const cat = String(tx.record_category || '').trim();
        if (cat === '調劑') {
            return String(tx.station || '').trim() === station;
        }
        if (cat === '調撥') {
            const outDept = String(tx.out_dept || '').trim();
            const inDept = String(tx.in_dept || '').trim();
            return outDept === station || inDept === station;
        }
        return false;
    }

    window.openCtrlRealtimeBalanceModal = async function (mode = 'dispense', opts = {}) {
        if (isFetchingRealtimeBalance) return;

        const station = getCurrentStation();
        if (!station) {
            await Swal.fire('缺少單位資訊', '無法取得目前登入單位', 'warning');
            return;
        }

        isFetchingRealtimeBalance = true;
        if (typeof Swal !== 'undefined') {
            Swal.fire({
                title: '計算即時結存中...',
                text: `單位：${station}（依正常管制藥 LOG 計算）`,
                allowOutsideClick: false,
                allowEscapeKey: false,
                didOpen: () => Swal.showLoading()
            });
        }

        const nowTp = nowTaipeiStr();
        const todayStr = getTaipeiTodayStr();
        const periodStart = toTaipeiTimeStr(opts.startDateTime || `${todayStr} 00:00:00`);
        const periodEnd = toTaipeiTimeStr(opts.endDateTime || nowTp);

        let allTx = [];
        try {
            const rows = await API.get('getTransactions', {
                endDate: periodEnd.substring(0, 10),
                category: '全部',
                isCtrl: '1'
            });
            allTx = Array.isArray(rows) ? rows : [];
        } catch (err) {
            await Swal.fire('查詢失敗', err?.message || '無法取得管制藥 LOG 資料', 'error');
            isFetchingRealtimeBalance = false;
            return;
        } finally {
            isFetchingRealtimeBalance = false;
        }

        const balMap = {};
        const periodNetMap = {};

        allTx.forEach(tx => {
            if (!isStationCtrlTx(tx, station)) return;
            const ts = toTaipeiTimeStr(tx.created_at);
            if (!ts || ts > periodEnd) return;

            const invUpper = String(tx.inv_code || '').trim().toUpperCase();
            if (!invUpper) return;

            const delta = calcSignedDeltaForStation(tx, station);
            balMap[invUpper] = toSafeNumber(balMap[invUpper], 0) + delta;

            if (ts >= periodStart && ts <= periodEnd) {
                periodNetMap[invUpper] = toSafeNumber(periodNetMap[invUpper], 0) + delta;
            }
        });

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
                const bal = toSafeNumber(balMap[invUpper], 0);
                const netShift = toSafeNumber(periodNetMap[invUpper], 0);
                const netText = netShift > 0 ? `+${netShift}` : `${netShift}`;
                const balCls = bal < 0 ? 'text-danger' : (bal > 0 ? 'text-primary' : 'text-secondary');

                return `
                    <tr>
                        <td class="font-monospace fw-bold">${API.escapeHtml(inv)}</td>
                        <td class="font-monospace small">${API.escapeHtml(d.price_code || '-')}</td>
                        <td class="text-start fw-bold">${API.escapeHtml(d.drug_name || '')}</td>
                        <td class="small text-muted">${API.escapeHtml(netText)}</td>
                        <td class="fw-bold fs-6 ${balCls}">${API.escapeHtml(String(bal))}</td>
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
                        <span class="font-monospace">起訖區間：${API.escapeHtml(periodStart)} ～ ${API.escapeHtml(periodEnd)}</span>
                    </div>
                    <input type="text" id="swalCtrlRealtimeBalSearch" class="form-control form-control-sm mb-2" placeholder="篩選藥品代碼、批價代碼或藥名..." autocomplete="off">
                    <div class="table-responsive border rounded" style="max-height: 380px; overflow-y: auto;">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 small">
                            <thead class="table-danger sticky-top">
                                <tr>
                                    <th style="width:15%;">藥品代碼</th>
                                    <th style="width:15%;">批價代碼</th>
                                    <th class="text-start">管制藥品名稱</th>
                                    <th style="width:15%;">區間淨異動</th>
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
