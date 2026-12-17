// js/handover_review_guard.js
(function () {
    const DONE_STATUS_SET = new Set(['已覆核', '異常', '已輸入SAP', '不輸入SAP']);

    function isTransactionReviewDone(r) {
        const st = String(r?.sap_status || '').trim();
        const act = String(r?.action_type || '').trim();
        if (act === '管針調還') {
            return st === '已覆核';
        }
        return DONE_STATUS_SET.has(st);
    }

    function getDefaultPeriod() {
        const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
        return { start: `${today} 00:00:00`, end: `${today} 23:59:59` };
    }

    function toComparableTime(dtStr, isEnd = false) {
        const s = String(dtStr || '').trim();
        if (!s) return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
            return isEnd ? `${s} 23:59:59` : `${s} 00:00:00`;
        }
        return s.replace('T', ' ').substring(0, 19);
    }

    function toTaipeiComparable(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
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

    function belongsToCurrentStation(r, currentStation) {
        if (!currentStation) return true;
        const st = String(r.station || '').trim();
        const outD = String(r.out_dept || '').trim();
        const inD = String(r.in_dept || '').trim();
        const isTransfer = String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥');
        if (isTransfer) return outD === currentStation || inD === currentStation || st === currentStation;
        return st === currentStation;
    }

    async function countUnreviewedInPeriod(customPeriod = null) {
        const { start, end } = customPeriod?.start && customPeriod?.end ? customPeriod : getDefaultPeriod();
        const startDate = String(start).substring(0, 10);
        const endDate = String(end).substring(0, 10);
        const currentStation = String(window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        const rows = await API.get('getTransactions', { startDate, endDate, isCtrl: '1' });
        const minCmp = toComparableTime(start, false);
        const maxCmp = toComparableTime(end, true);

        const inRangeNormal = (Array.isArray(rows) ? rows : []).filter(r => {
            if (r.record_status === '已作廢') return false;
            if (!belongsToCurrentStation(r, currentStation)) return false;
            const created = toTaipeiComparable(r.created_at);
            if (!created) return false;
            if (minCmp && created < minCmp) return false;
            if (maxCmp && created > maxCmp) return false;
            return true;
        });

        const unreviewed = inRangeNormal.filter(r => !isTransactionReviewDone(r));
        return { unreviewedCount: unreviewed.length, start, end, startDate, endDate };
    }

    window.checkHandoverUnreviewedBlock = async function (customPeriod = null) {
        const info = await countUnreviewedInPeriod(customPeriod);
        if (info.unreviewedCount > 0) {
            const go = await Swal.fire({
                icon: 'warning',
                title: '尚有未完成紀錄',
                text: `交接統計區間內仍有 ${info.unreviewedCount} 筆管制藥紀錄尚未完成覆核／入 SAP，請先處理後再封存。`,
                showCancelButton: true,
                confirmButtonText: '前往覆核',
                cancelButtonText: '留在交接頁',
                confirmButtonColor: '#dc3545'
            });
            if (go.isConfirmed) {
                window.jumpToCtrlHistoryUnreviewed?.({
                    startStr: info.start,
                    endStr: info.end,
                    startDate: info.startDate,
                    endDate: info.endDate
                });
            }
            return true;
        }
        return false;
    };

    window.refreshHandoverReviewBanner = async function () {};
})();
