// js/abnormal_list.js
(function () {
    let isAbnormalLoading = false;
    let cachedHandovers = [];
    let cachedAbnormalTx = [];

    function getCurrentStationName() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function toTaipeiStr(raw) {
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
        const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[1]} ${m[2]}`;
        return s.replace('T', ' ').substring(0, 19);
    }

    function parseFilterBoundary(val, isEnd = false) {
        const raw = String(val || '').trim();
        if (!raw) return '';
        const clean = raw.replace('T', ' ');
        if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
            return isEnd ? `${clean} 23:59:59` : `${clean} 00:00:00`;
        }
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(clean)) {
            return isEnd ? `${clean}:59` : `${clean}:00`;
        }
        return clean.substring(0, 19);
    }

    function isInTimeRange(tpTime, startBound, endBound) {
        if (!startBound && !endBound) return true;
        const ts = toTaipeiStr(tpTime);
        if (!ts) return false;
        if (startBound && ts < startBound) return false;
        if (endBound && ts > endBound) return false;
        return true;
    }

    function extractHandoverAbnormalSummary(ho) {
        if (!ho || String(ho.check_status || '').trim() === '已作廢') return null;

        const directReason = String(
            ho.abnormal_handover_reason ||
            ho.abnormal_reason ||
            ho.handover_abnormal_reason ||
            ''
        ).trim();

        const diffItems = [];
        const snapReasons = [];
        if (Array.isArray(ho.snapshot)) {
            ho.snapshot.forEach(s => {
                if (!s) return;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '')
                    ? Number(s.actual_qty)
                    : theo;
                const inv = String(s.inv_code || '').trim();
                const rsn = String(s.abnormal_reason || '').trim();
                if (act !== theo) {
                    const diff = act - theo;
                    diffItems.push(`${inv}（理論 ${theo} / 實交 ${act}，差 ${diff > 0 ? '+' + diff : diff}）`);
                }
                if (rsn) {
                    snapReasons.push(`${inv}：${rsn}`);
                }
            });
        }

        if (!directReason && !diffItems.length && !snapReasons.length) {
            return null;
        }

        const parts = [];
        if (directReason) parts.push(directReason);
        if (diffItems.length) parts.push(`差異品項：${diffItems.join('、')}`);
        if (!directReason && snapReasons.length) parts.push(snapReasons.join('；'));

        return {
            id: ho.id,
            timeStr: toTaipeiTimeStr(ho.locked_end || ho.completed_at || ho.created_at),
            shiftType: String(ho.shift_type || '').trim() || '-',
            checkStatus: String(ho.check_status || '').trim() || '-',
            handoverName: String(ho.handover_name || ho.handover_emp_id || '-').trim(),
            receiverName: String(ho.receiver_name || ho.receiver_emp_id || '-').trim(),
            reasonText: parts.join('｜')
        };
    }

    function belongsToStation(tx, station) {
        if (!station) return true;
        const st = String(tx.station || '').trim();
        const outD = String(tx.out_dept || '').trim();
        const inD = String(tx.in_dept || '').trim();
        if (String(tx.record_category || '').trim() === '調撥') {
            return outD === station || inD === station || st === station;
        }
        return st === station;
    }

    function renderAbnormalLists() {
        const hoBody = document.getElementById('abnHandoverListBody');
        const txBody = document.getElementById('abnTxListBody');
        const hoBadge = document.getElementById('abnHandoverCountBadge');
        const txBadge = document.getElementById('abnTxCountBadge');
        if (!hoBody || !txBody) return;

        const startBound = parseFilterBoundary(document.getElementById('abnStartDateTime')?.value, false);
        const endBound = parseFilterBoundary(document.getElementById('abnEndDateTime')?.value, true);
        const kw = String(document.getElementById('abnKeywordInput')?.value || '').trim().toUpperCase();

        const filteredHo = (cachedHandovers || [])
            .map(extractHandoverAbnormalSummary)
            .filter(Boolean)
            .filter(item => isInTimeRange(item.timeStr, startBound, endBound))
            .filter(item => {
                if (!kw) return true;
                return `${item.id} ${item.shiftType} ${item.handoverName} ${item.receiverName} ${item.reasonText}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => String(b.timeStr || '').localeCompare(String(a.timeStr || '')));

        const filteredTx = (cachedAbnormalTx || [])
            .filter(tx => isInTimeRange(tx.created_at, startBound, endBound))
            .filter(tx => {
                if (!kw) return true;
                return `${tx.inv_code || ''} ${tx.price_code || ''} ${tx.drug_name || ''} ${tx.action_type || ''} ${tx.review_reason || ''} ${tx.operator_name || ''} ${tx.reviewed_by_name || ''}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => toTaipeiStr(b.created_at).localeCompare(toTaipeiStr(a.created_at)));

        if (hoBadge) hoBadge.textContent = `${filteredHo.length} 筆`;
        if (txBadge) txBadge.textContent = `${filteredTx.length} 筆`;

        if (!filteredHo.length) {
            hoBody.innerHTML = '<tr><td colspan="5" class="text-muted py-4">目前條件下無交接班異常紀錄</td></tr>';
        } else {
            hoBody.innerHTML = filteredHo.map(item => {
                const safeId = String(item.id || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                return `
                    <tr>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(item.timeStr || '-')}</td>
                        <td>
                            <span class="badge bg-dark">${API.escapeHtml(item.shiftType)}</span>
                            <div class="small mt-1"><span class="badge ${item.checkStatus === '已完成' ? 'bg-success' : 'bg-warning text-dark'}">${API.escapeHtml(item.checkStatus)}</span></div>
                        </td>
                        <td class="small">
                            <div>交：<strong>${API.escapeHtml(item.handoverName)}</strong></div>
                            <div>接：<strong>${API.escapeHtml(item.receiverName)}</strong></div>
                        </td>
                        <td class="text-start small text-danger fw-bold">${API.escapeHtml(item.reasonText)}</td>
                        <td class="text-nowrap">
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="openHandoverDetailById('${safeId}')">明細</button>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        if (!filteredTx.length) {
            txBody.innerHTML = '<tr><td colspan="5" class="text-muted py-4">目前條件下無調劑管制藥 LOG 異常紀錄</td></tr>';
        } else {
            txBody.innerHTML = filteredTx.map(tx => {
                const tp = toTaipeiStr(tx.created_at);
                const qtyNum = Number(tx.quantity ?? 0);
                const reason = String(tx.review_reason || '').trim() || '（未填寫原因）';
                const reviewer = String(tx.reviewed_by_name || tx.reviewed_by_id || '').trim();
                const revAt = toTaipeiStr(tx.reviewed_at || '');
                return `
                    <tr>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(tp || '-')}</td>
                        <td class="text-start small">
                            <div class="fw-bold font-monospace">${API.escapeHtml(tx.inv_code || '')} <span class="text-danger">${API.escapeHtml(tx.action_type || '')}</span></div>
                            <div>${API.escapeHtml(tx.drug_name || '')}</div>
                        </td>
                        <td class="fw-bold text-nowrap ${qtyNum < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(qtyNum))}</td>
                        <td class="text-start small">
                            <div class="text-danger fw-bold">${API.escapeHtml(reason)}</div>
                            ${(reviewer || revAt) ? `<div class="text-muted" style="font-size:0.75rem;">覆核：${API.escapeHtml(reviewer || '-')} (${API.escapeHtml(revAt || '-')})</div>` : ''}
                        </td>
                        <td class="text-nowrap">
                            <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="window.switchTab?.('ctrl-history')">覆核頁</button>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }

    async function fetchAndRenderAbnormalList() {
        if (isAbnormalLoading) return;
        const station = getCurrentStationName();
        const stBadge = document.getElementById('abnStationBadge');
        if (stBadge) stBadge.textContent = station ? `📍 ${station}` : '';

        const startVal = String(document.getElementById('abnStartDateTime')?.value || '').trim();
        const endVal = String(document.getElementById('abnEndDateTime')?.value || '').trim();
        const startBound = parseFilterBoundary(startVal, false);
        const endBound = parseFilterBoundary(endVal, true);

        if (startBound && endBound && endBound < startBound) {
            await Swal.fire('時間區間錯誤', '結束時間不可早於開始時間', 'warning');
            return;
        }

        isAbnormalLoading = true;
        try {
            const txParams = {
                category: '全部',
                isCtrl: '1'
            };
            if (startBound) txParams.startDate = startBound.substring(0, 10);
            if (endBound) txParams.endDate = endBound.substring(0, 10);

            const [hoRes, txRes] = await Promise.all([
                station ? API.get('getHandovers', { station }).catch(() => []) : Promise.resolve([]),
                API.get('getTransactions', txParams).catch(() => [])
            ]);

            cachedHandovers = Array.isArray(hoRes) ? hoRes : [];
            cachedAbnormalTx = (Array.isArray(txRes) ? txRes : []).filter(tx => {
                if (!tx || tx.record_status === '已作廢') return false;
                if (!belongsToStation(tx, station)) return false;
                return String(tx.review_status || '').trim() === '異常';
            });

            renderAbnormalLists();
        } catch (err) {
            await Swal.fire('載入失敗', err.message || '無法取得異常清單資料', 'error');
        } finally {
            isAbnormalLoading = false;
        }
    }

    window.initAbnormalListView = async function () {
        const sEl = document.getElementById('abnStartDateTime');
        const eEl = document.getElementById('abnEndDateTime');
        if (sEl) sEl.value = '';
        if (eEl) eEl.value = '';
        await fetchAndRenderAbnormalList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('abnSearchBtn')?.addEventListener('click', fetchAndRenderAbnormalList);
        document.getElementById('abnClearTimeBtn')?.addEventListener('click', async () => {
            const sEl = document.getElementById('abnStartDateTime');
            const eEl = document.getElementById('abnEndDateTime');
            if (sEl) sEl.value = '';
            if (eEl) eEl.value = '';
            await fetchAndRenderAbnormalList();
        });
        document.getElementById('abnKeywordInput')?.addEventListener('input', renderAbnormalLists);
        ['abnStartDateTime', 'abnEndDateTime'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderAbnormalLists);
        });
    });
})();
