// js/ctrl_query_only.js
(function () {
    let ctrlQueryRowsCache = [];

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
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''} ${r.operator_name || ''} ${r.station || ''} ${r.out_dept || ''} ${r.in_dept || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            return true;
        });
    }

    function renderQueryView() {
        const container = document.getElementById('ctrlQueryContainer');
        const groupBadge = document.getElementById('ctrlQueryGroupCountBadge');
        const totalBadge = document.getElementById('ctrlQueryTotalBadge');
        if (!container) return;

        const rows = getFilteredQueryRows();
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;
        if (groupBadge) groupBadge.textContent = '查詢清單';

        if (!rows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的管制藥紀錄</div>';
            return;
        }

        container.innerHTML = `
            <div class="table-responsive">
                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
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
                    <tbody>
                        ${rows.map(r => {
                            const voided = r.record_status === '已作廢';
                            const cat = classifyCategory(r);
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

                            return `
                                <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                                    <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                                    <td class="small">${stationInfo}</td>
                                    <td><span class="badge bg-danger">${API.escapeHtml(cat)}</span></td>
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
                                    <td><span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                                    <td><span class="badge bg-secondary">${API.escapeHtml(getReviewStatus(r))}</span></td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    window.fetchCtrlQueryOnlyFromDB = async function () {
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('ctrlQueryStartDate');
        const eEl = document.getElementById('ctrlQueryEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;

        try {
            const rows = await API.get('getTransactions', {
                startDate: sEl?.value || today,
                endDate: eEl?.value || today,
                category: '全部',
                isCtrl: '1'
            });
            ctrlQueryRowsCache = Array.isArray(rows) ? rows : [];
            renderQueryView();
        } catch (err) {
            console.warn('查詢管制藥紀錄失敗:', err);
        }
    };

    function downloadQueryCsv() {
        const rows = getFilteredQueryRows();
        if (!rows.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const headers = ['時間（台灣）', '單位', '撥出', '撥入', '作業類別', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態'];
        const lines = [headers.join(',')].concat(rows.map(r => {
            const voided = r.record_status === '已作廢';
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            return [
                toTaipeiTimeStr(r.created_at),
                r.station || '',
                r.out_dept || '',
                r.in_dept || '',
                classifyCategory(r),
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
        document.getElementById('ctrlQuerySearchBtn')?.addEventListener('click', window.fetchCtrlQueryOnlyFromDB);
        document.getElementById('ctrlQueryDownloadCsvBtn')?.addEventListener('click', downloadQueryCsv);
        ['ctrlQueryStationFilter', 'ctrlQueryTypeFilter', 'ctrlQueryKeyword', 'ctrlQueryReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', renderQueryView);
            document.getElementById(id)?.addEventListener('change', renderQueryView);
        });
    });
})();
