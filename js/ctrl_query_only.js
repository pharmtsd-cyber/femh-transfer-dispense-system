// js/ctrl_query_only.js
(function () {
    let ctrlQueryRowsCache = [];
    let stationHandoversCache = [];
    let isQueryLoading = false;
    let hasInitializedQueryStation = false;
    let userChangedStation = false;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTaipeiTodayStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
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

    function normalizeShiftName(raw) {
        const s = String(raw || '').trim();
        if (s === '開門班' || s === '開台交接') return '開門班';
        if (s === '交接班' || s === '換班交接') return '交接班';
        if (s === '關門班' || s === '當日結算交接') return '關門班';
        return s || '其他／未分班';
    }

    function classifyCategory(r) {
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function formatOrderNo(r) {
        const isReturn = classifyCategory(r) === '退藥';
        const val = isReturn
            ? (r.return_no || r.prescribe_no || '')
            : (r.prescribe_no || r.return_no || '');
        return String(val || '').trim() || '-';
    }

    function formatPatientNo(r) {
        return String(r.patient_no || '').trim() || '-';
    }

    function formatNonTodayPrescribeDate(r) {
        const todayStr = getTaipeiTodayStr();
        const pDate = String(r.prescribe_date || '').trim();
        if (!pDate || pDate === todayStr) return '-';
        return pDate;
    }

    function getReviewStatus(r) {
        if (r.record_status === '已作廢') return '免覆核';
        return (r.sap_status || '').trim() || '待處理';
    }

    function renderReviewBadgeHtml(r) {
        if (r.record_status === '已作廢') {
            return '<span class="badge bg-light text-muted border">免覆核</span>';
        }
        const st = getReviewStatus(r);
        if (st === '已覆核' || st === '已輸入SAP') {
            return `<span class="badge bg-success">${API.escapeHtml(st)}</span>`;
        }
        if (st === '不輸入SAP' || st === '異常') {
            const title = r.sap_reason ? ` title="${API.escapeHtml(r.sap_reason)}"` : '';
            return `<span class="badge bg-warning text-dark"${title}>${API.escapeHtml(st)}</span>`;
        }
        return `<span class="badge bg-secondary">${API.escapeHtml(st)}</span>`;
    }

    function hasModifiedOrVoidRecord(r) {
        if (!r) return false;
        if (r.record_status === '已作廢') return true;
        if (String(r.updated_at || '').trim() !== '') return true;
        if (String(r.void_reason || '').trim() !== '' || String(r.void_name || '').trim() !== '') return true;
        if (String(r.sap_updated_at || '').trim() !== '' && String(r.sap_reason || '').trim() !== '') return true;
        return false;
    }

    function applyDefaultCtrlQueryStation(force = false) {
        const sel = document.getElementById('ctrlQueryStationFilter');
        if (!sel) return;
        if (!force && userChangedStation) return;

        const loginStation = String(
            window.currentUser?.station || document.getElementById('stationSelect')?.value || ''
        ).trim();

        if (!loginStation) {
            sel.value = '全部';
            return;
        }

        const exists = Array.from(sel.options).some(opt => opt.value === loginStation);
        if (!exists) {
            const opt = document.createElement('option');
            opt.value = loginStation;
            opt.textContent = loginStation;
            sel.appendChild(opt);
        }

        sel.value = loginStation;
    }

    window.openCtrlQueryDetailModal = async function (txId) {
        const r = ctrlQueryRowsCache.find(item => String(item.id) === String(txId));
        if (!r) return;

        const createdTp = toTaipeiTimeStr(r.created_at);
        const updatedTp = toTaipeiTimeStr(r.updated_at || r.sap_updated_at || '');
        const revSt = getReviewStatus(r);

        await Swal.fire({
            title: '管制藥紀錄異動／作廢明細',
            html: `
                <div class="text-start small">
                    <div class="mb-1"><strong>藥品：</strong>${API.escapeHtml(r.inv_code || '')} - ${API.escapeHtml(r.drug_name || '')}</div>
                    <div class="mb-1"><strong>建立時間：</strong><span class="font-monospace">${API.escapeHtml(createdTp || '-')}</span></div>
                    <div class="mb-1"><strong>紀錄狀態：</strong>${API.escapeHtml(r.record_status || '正常')}｜<strong>覆核狀態：</strong>${API.escapeHtml(revSt)}</div>
                    <div class="mb-1"><strong>數量：</strong>${API.escapeHtml(String(r.quantity ?? '-'))}｜<strong>操作人員：</strong>${API.escapeHtml(r.operator_name || '-')}</div>
                    <div class="mb-1"><strong>異動／編輯時間：</strong><span class="font-monospace">${API.escapeHtml(updatedTp || '-')}</span></div>
                    <div class="mb-1"><strong>作廢人員／理由：</strong>${API.escapeHtml(r.void_name || '-')}${r.void_emp_id ? ` (${API.escapeHtml(r.void_emp_id)})` : ''}｜${API.escapeHtml(r.void_reason || '-')}</div>
                    <div class="mb-1"><strong>覆核人員／備註：</strong>${API.escapeHtml(r.sap_updated_by_name || '-')}｜${API.escapeHtml(r.sap_reason || r.remark || '-')}</div>
                </div>
            `,
            confirmButtonText: '關閉'
        });
    };

    window.jumpToHandoverDetailFromQuery = function (handoverId) {
        if (!handoverId) return;
        if (typeof window.openHandoverDetailById === 'function') {
            window.openHandoverDetailById(handoverId);
            return;
        }
        window.switchTab?.('ctrl-handover');
    };

    function resolveShiftSegmentInfoForRow(r, handovers) {
        const ts = toTaipeiTimeStr(r.created_at);
        if (!ts) return { seg: '其他／未分班', handoverId: '' };

        const validHos = (handovers || [])
            .filter(h => h && String(h.check_status || '').trim() !== '已作廢')
            .map(h => ({
                id: String(h.id || '').trim(),
                shift: normalizeShiftName(h.shift_type),
                start: toTaipeiTimeStr(h.period_start || h.created_at),
                end: toTaipeiTimeStr(h.locked_end || h.created_at)
            }))
            .filter(h => ['開門班', '交接班', '關門班'].includes(h.shift));

        const matched = validHos.find(h => {
            if (h.start && ts < h.start) return false;
            if (h.end && ts > h.end) return false;
            return true;
        });

        return matched
            ? { seg: matched.shift, handoverId: matched.id }
            : { seg: '其他／未分班', handoverId: '' };
    }

    function resolveShiftSegmentForRow(r, handovers) {
        return resolveShiftSegmentInfoForRow(r, handovers).seg;
    }

    function getFilteredQueryRows() {
        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const typeFilter = document.getElementById('ctrlQueryTypeFilter')?.value || '全部';
        const kw = (document.getElementById('ctrlQueryKeyword')?.value || '').trim().toUpperCase();
        const revFilter = document.getElementById('ctrlQueryReviewStatus')?.value || '全部';

        return (ctrlQueryRowsCache || []).filter(r => {
            if (stationFilter !== '全部') {
                const st = String(r.station || '').trim();
                const outD = String(r.out_dept || '').trim();
                const inD = String(r.in_dept || '').trim();
                if (st !== stationFilter && outD !== stationFilter && inD !== stationFilter) return false;
            }

            const cat = classifyCategory(r);
            if (typeFilter !== '全部' && cat !== typeFilter) return false;

            const stText = getReviewStatus(r);
            if (revFilter !== '全部') {
                if (r.record_status === '已作廢') return false;
                if (stText !== revFilter) return false;
            }

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''} ${r.operator_name || ''} ${r.station || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.action_type || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            return true;
        });
    }

    function renderQueryRowHtml(r) {
        const voided = r.record_status === '已作廢';
        const cat = classifyCategory(r);
        const workItemText = String(r.action_type || '').trim();
        const workItemHtml = workItemText
            ? `<div class="small text-dark mt-1">${API.escapeHtml(workItemText)}</div>`
            : '';

        const stationInfo = cat === '調撥管制藥'
            ? `${API.escapeHtml(r.out_dept || '-')} ➔ ${API.escapeHtml(r.in_dept || '-')}`
            : API.escapeHtml(r.station || '-');
        const balText = voided
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');
        const nonTodayDate = formatNonTodayPrescribeDate(r);
        const dateHtml = nonTodayDate !== '-'
            ? `<span class="badge bg-info text-dark">${API.escapeHtml(nonTodayDate)}</span>`
            : '-';

        const detailBtnHtml = hasModifiedOrVoidRecord(r)
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1 ms-1" onclick="openCtrlQueryDetailModal('${escapeJsSingleQuote(r.id)}')">詳細</button>`
            : '';

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                <td class="small">${stationInfo}</td>
                <td>
                    <span class="badge bg-danger">${API.escapeHtml(cat)}</span>
                    ${workItemHtml}
                </td>
                <td class="font-monospace small">${dateHtml}</td>
                <td class="font-monospace small">${API.escapeHtml(formatOrderNo(r))}</td>
                <td class="font-monospace small">${API.escapeHtml(formatPatientNo(r))}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td>
                    <span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    ${detailBtnHtml}
                </td>
                <td>${renderReviewBadgeHtml(r)}</td>
            </tr>
        `;
    }

    function renderQueryView() {
        const container = document.getElementById('ctrlQueryContainer');
        const groupBadge = document.getElementById('ctrlQueryGroupCountBadge');
        const totalBadge = document.getElementById('ctrlQueryTotalBadge');
        if (!container) return;

        const rows = getFilteredQueryRows();
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            if (groupBadge) groupBadge.textContent = '0 班別段';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的管制藥紀錄</div>';
            return;
        }

        const order = ['開門班', '交接班', '關門班', '其他／未分班'];
        const buckets = {};
        const bucketHandoverIds = {};
        rows.forEach(r => {
            const info = resolveShiftSegmentInfoForRow(r, stationHandoversCache);
            const seg = info.seg;
            if (!buckets[seg]) buckets[seg] = [];
            buckets[seg].push(r);
            if (!bucketHandoverIds[seg] && info.handoverId) {
                bucketHandoverIds[seg] = info.handoverId;
            }
        });

        const activeSegments = order.filter(k => buckets[k] && buckets[k].length > 0);
        if (groupBadge) groupBadge.textContent = `${activeSegments.length} 班別段`;

        const tableHead = `
            <thead class="table-danger">
                <tr>
                    <th>時間（台灣）</th>
                    <th>單位／流向</th>
                    <th>作業類別</th>
                    <th>處方日期</th>
                    <th>領藥號/退藥號</th>
                    <th>病歷號</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>結存量</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態</th>
                </tr>
            </thead>
        `;

        container.innerHTML = activeSegments.map(seg => {
            const list = [...buckets[seg]].sort((a, b) => toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at)));
            const normalList = list.filter(x => x.record_status !== '已作廢');
            const hdrCls = seg === '開門班'
                ? 'bg-success bg-opacity-10 text-success'
                : (seg === '交接班'
                    ? 'bg-primary bg-opacity-10 text-primary'
                    : (seg === '關門班' ? 'bg-dark bg-opacity-10 text-dark' : 'bg-secondary bg-opacity-10 text-secondary'));

            const hoId = bucketHandoverIds[seg] || '';
            const jumpBtnHtml = hoId
                ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 fw-bold" onclick="jumpToHandoverDetailFromQuery('${escapeJsSingleQuote(hoId)}')">查看交接班(詳細)</button>`
                : '';

            return `
                <div class="card mb-3 border-danger">
                    <div class="card-header ${hdrCls} d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div class="d-flex align-items-center gap-2">
                            <strong>${API.escapeHtml(seg)}</strong>
                            ${jumpBtnHtml}
                        </div>
                        <span class="small fw-bold">正常筆數：${normalList.length} 筆（總 ${list.length} 筆）</span>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                            ${tableHead}
                            <tbody>${list.map(renderQueryRowHtml).join('')}</tbody>
                        </table>
                    </div>
                </div>
            `;
        }).join('');
    }

    window.fetchCtrlQueryOnlyFromDB = async function () {
        if (isQueryLoading) return;
        applyDefaultCtrlQueryStation(false);

        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('ctrlQueryStartDate');
        const eEl = document.getElementById('ctrlQueryEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;

        const startDate = sEl?.value || today;
        const endDate = eEl?.value || today;
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const hoStation = stationFilter !== '全部'
            ? stationFilter
            : (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        isQueryLoading = true;
        try {
            const [rows, hoList] = await Promise.all([
                API.get('getTransactions', {
                    startDate,
                    endDate,
                    category: '全部',
                    isCtrl: '1'
                }),
                hoStation ? API.get('getHandovers', { station: hoStation }).catch(() => []) : Promise.resolve([])
            ]);
            ctrlQueryRowsCache = Array.isArray(rows) ? rows : [];
            stationHandoversCache = Array.isArray(hoList) ? hoList : [];
            renderQueryView();
        } catch (err) {
            console.warn('查詢管制藥紀錄失敗:', err);
        } finally {
            isQueryLoading = false;
        }
    };

    window.initCtrlQueryOnlySection = async function () {
        applyDefaultCtrlQueryStation(true);
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('ctrlQueryStartDate');
        const eEl = document.getElementById('ctrlQueryEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;
        await window.fetchCtrlQueryOnlyFromDB();
    };

    function downloadQueryCsv() {
        const rows = getFilteredQueryRows();
        if (!rows.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const headers = ['班別分段', '時間（台灣）', '單位', '撥出', '撥入', '作業類別', '工作項目', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態'];
        const lines = [headers.join(',')].concat(rows.map(r => {
            const voided = r.record_status === '已作廢';
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            return [
                resolveShiftSegmentForRow(r, stationHandoversCache),
                toTaipeiTimeStr(r.created_at),
                r.station || '',
                r.out_dept || '',
                r.in_dept || '',
                classifyCategory(r),
                r.action_type || '',
                formatNonTodayPrescribeDate(r),
                formatOrderNo(r),
                formatPatientNo(r),
                r.inv_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                balCsv,
                r.operator_name || '',
                r.record_status || '正常',
                getReviewStatus(r)
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
        }));

        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `管制藥紀錄查詢_${getTaipeiTodayStr()}.csv`;
        a.click();
    }

    document.addEventListener('DOMContentLoaded', () => {
        applyDefaultCtrlQueryStation(false);
        document.getElementById('ctrlQuerySearchBtn')?.addEventListener('click', window.fetchCtrlQueryOnlyFromDB);
        document.getElementById('ctrlQueryDownloadCsvBtn')?.addEventListener('click', downloadQueryCsv);
        document.getElementById('ctrlQueryKeyword')?.addEventListener('input', renderQueryView);

        document.getElementById('ctrlQueryStationFilter')?.addEventListener('change', () => {
            userChangedStation = true;
            renderQueryView();
        });

        ['ctrlQueryTypeFilter', 'ctrlQueryReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderQueryView);
        });
    });
})();
