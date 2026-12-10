// js/ctrl_query_only.js
(function () {
    let queryRowsCache = [];

    function getLoginStationName() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function syncQueryStationFilterDefault(forceDefault = false) {
        const sel = document.getElementById('ctrlQueryStationFilter');
        if (!sel) return;
        const station = getLoginStationName();
        if (station && !Array.from(sel.options).some(o => o.value === station)) {
            const opt = document.createElement('option');
            opt.value = station;
            opt.textContent = station;
            sel.appendChild(opt);
        }
        if (forceDefault || !sel.dataset.userPicked) {
            if (station && Array.from(sel.options).some(o => o.value === station)) {
                sel.value = station;
            } else {
                sel.value = '全部';
            }
        }
    }

    function getTodayDateStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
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
        return s;
    }

    function isVoidRow(r) {
        return r.record_status === '已作廢';
    }

    function classifyCtrlCategory(r) {
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function getReviewStatusText(r) {
        if (isVoidRow(r)) return '免覆核';
        return (r.sap_status || '').trim() || '待處理';
    }

    function resolveShiftSegment(tpTime) {
        const list = Array.isArray(window.handoverList)
            ? window.handoverList
                .filter(h => h && h.check_status !== '已作廢')
                .map(h => ({
                    id: h.id,
                    shift: h.shift_type || '交接班',
                    start: toTaipeiStr(h.period_start || h.created_at || ''),
                    end: toTaipeiStr(h.locked_end || h.created_at || '')
                }))
                .filter(h => h.start && h.end)
                .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
            : [];

        for (const seg of list) {
            if (tpTime >= seg.start && tpTime <= seg.end) {
                return {
                    key: `${seg.start} ～ ${seg.end}｜${seg.shift}`,
                    sortKey: `${seg.start}|${seg.end}|${seg.shift}`
                };
            }
        }

        const datePrefix = tpTime.substring(0, 10) || getTodayDateStr();
        return {
            key: `${datePrefix} 00:00:00 ～ ${datePrefix} 23:59:59｜未歸屬交接班段`,
            sortKey: `${datePrefix} 00:00:00|${datePrefix} 23:59:59|zzz`
        };
    }

    function filterQueryRows(rows) {
        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const typeFilter = document.getElementById('ctrlQueryTypeFilter')?.value || '全部';
        const kw = (document.getElementById('ctrlQueryKeyword')?.value || '').trim().toUpperCase();
        const revFilter = document.getElementById('ctrlQueryReviewStatus')?.value || '全部';

        return (rows || []).filter(r => {
            if (stationFilter !== '全部') {
                const st = String(r.station || '').trim();
                const outD = String(r.out_dept || '').trim();
                const inD = String(r.in_dept || '').trim();
                const cat = classifyCtrlCategory(r);

                if (cat === '調撥管制藥') {
                    if (outD !== stationFilter && inD !== stationFilter && st !== stationFilter) return false;
                } else {
                    if (st !== stationFilter) return false;
                }
            }

            if (typeFilter !== '全部' && classifyCtrlCategory(r) !== typeFilter) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.patient_no || ''} ${r.operator_name || ''} ${r.out_dept || ''} ${r.in_dept || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            if (revFilter !== '全部') {
                if (isVoidRow(r)) return false;
                if (getReviewStatusText(r) !== revFilter) return false;
            }
            return true;
        });
    }

    function renderStatusBadge(r) {
        if (isVoidRow(r)) return '<span class="badge bg-light text-muted border">免覆核（已作廢）</span>';
        const st = getReviewStatusText(r);
        if (st === '已覆核') return '<span class="badge bg-success">已覆核</span>';
        if (st === '異常') return '<span class="badge bg-warning text-dark">異常</span>';
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function renderQueryRowHtml(r) {
        const voided = isVoidRow(r);
        const catLabel = classifyCtrlCategory(r);
        const badgeClass = catLabel === '調撥管制藥'
            ? 'bg-primary'
            : (catLabel === '退藥' ? 'bg-warning text-dark' : 'bg-danger');
        const tpTime = toTaipeiStr(r.created_at);
        const balText = voided
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace small">${API.escapeHtml(tpTime)}</td>
                <td>
                    <span class="badge ${badgeClass}">${API.escapeHtml(catLabel)}</span>
                    <div class="small mt-1">${API.escapeHtml(r.action_type || '')}</div>
                </td>
                <td class="font-monospace small">${API.escapeHtml(r.prescribe_date || '-')}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold ${Number(r.quantity) < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td class="small">${API.escapeHtml(r.patient_no || '-')}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>${renderStatusBadge(r)}</td>
            </tr>
        `;
    }

    function renderQueryOnlyView() {
        syncQueryStationFilterDefault(false);
        const container = document.getElementById('ctrlQueryContainer');
        const groupBadge = document.getElementById('ctrlQueryGroupCountBadge');
        const totalBadge = document.getElementById('ctrlQueryTotalBadge');
        if (!container) return;

        const rows = filterQueryRows(queryRowsCache);
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            if (groupBadge) groupBadge.textContent = '0 交接段';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">查無符合條件的管制藥紀錄</div>';
            return;
        }

        const segMap = new Map();
        rows.forEach(r => {
            const tpTime = toTaipeiStr(r.created_at);
            const seg = resolveShiftSegment(tpTime);
            if (!segMap.has(seg.sortKey)) {
                segMap.set(seg.sortKey, { title: seg.key, items: [] });
            }
            segMap.get(seg.sortKey).items.push({ row: r, tpTime });
        });

        const sortedSegments = Array.from(segMap.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([, val]) => {
                val.items.sort((x, y) => x.tpTime.localeCompare(y.tpTime));
                return val;
            });

        if (groupBadge) groupBadge.textContent = `${sortedSegments.length} 交接段`;

        const tableHead = `
            <thead class="table-danger">
                <tr>
                    <th>時間（台灣）</th>
                    <th>作業／項目</th>
                    <th>處方日期</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>結存量</th>
                    <th>病歷號</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態</th>
                </tr>
            </thead>
        `;

        container.innerHTML = sortedSegments.map(seg => `
            <div class="card mb-3 border-danger">
                <div class="card-header bg-danger bg-opacity-10 d-flex justify-content-between align-items-center py-2">
                    <strong class="text-danger font-monospace small">${API.escapeHtml(seg.title)}</strong>
                    <span class="small fw-bold">${seg.items.length} 筆</span>
                </div>
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        ${tableHead}
                        <tbody>${seg.items.map(x => renderQueryRowHtml(x.row)).join('')}</tbody>
                    </table>
                </div>
            </div>
        `).join('');
    }

    window.fetchCtrlQueryOnlyFromDB = async function () {
        syncQueryStationFilterDefault(false);
        const startDate = document.getElementById('ctrlQueryStartDate')?.value || '';
        const endDate = document.getElementById('ctrlQueryEndDate')?.value || '';
        const rows = await API.get('getTransactions', { startDate, endDate, isCtrl: '1' });
        queryRowsCache = Array.isArray(rows) ? rows : [];
        renderQueryOnlyView();
    };

    function exportQueryOnlyCsv() {
        const rows = filterQueryRows(queryRowsCache);
        if (!rows.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const headers = ['交接班時間分段', '時間（台灣）', '分類', '項目', '處方日期', '藥品代碼', '藥品名稱', '數量', '結存量', '病歷號', '藥師', '紀錄狀態', '覆核狀態'];
        const sorted = [...rows].sort((a, b) => toTaipeiStr(a.created_at).localeCompare(toTaipeiStr(b.created_at)));
        const csvLines = [headers.join(',')].concat(sorted.map(r => {
            const tpTime = toTaipeiStr(r.created_at);
            const seg = resolveShiftSegment(tpTime);
            const voided = isVoidRow(r);
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            return [
                seg.key, tpTime, classifyCtrlCategory(r), r.action_type, r.prescribe_date,
                r.inv_code, r.drug_name, r.quantity, balCsv, r.patient_no, r.operator_name,
                r.record_status, getReviewStatusText(r)
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
        }));

        const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `管制藥紀錄查詢_${getTodayDateStr()}.csv`;
        a.click();
    }

    document.addEventListener('DOMContentLoaded', () => {
        const today = getTodayDateStr();
        const sEl = document.getElementById('ctrlQueryStartDate');
        const eEl = document.getElementById('ctrlQueryEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;

        syncQueryStationFilterDefault(false);

        const stSel = document.getElementById('ctrlQueryStationFilter');
        if (stSel) {
            stSel.addEventListener('change', () => {
                stSel.dataset.userPicked = '1';
                renderQueryOnlyView();
            });
        }

        document.getElementById('ctrlQuerySearchBtn')?.addEventListener('click', window.fetchCtrlQueryOnlyFromDB);
        document.getElementById('ctrlQueryDownloadCsvBtn')?.addEventListener('click', exportQueryOnlyCsv);

        ['ctrlQueryTypeFilter', 'ctrlQueryKeyword', 'ctrlQueryReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', renderQueryOnlyView);
            document.getElementById(id)?.addEventListener('change', renderQueryOnlyView);
        });
    });
})();
