// js/handover_review_guard.js
(function () {
    const DONE_STATUS_SET = new Set(['已覆核', '已輸入SAP', '不輸入SAP']);

    function parsePeriodRangeFromText() {
        const rangeEl = document.getElementById('handoverPeriodRangeText');
        const txt = (rangeEl?.textContent || '').trim();
        const matches = txt.match(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?/g) || [];
        if (matches.length >= 2) {
            return { start: matches[0], end: matches[1] };
        }
        if (matches.length === 1) {
            return { start: matches[0], end: matches[0] };
        }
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

        if (isTransfer) {
            return outD === currentStation || inD === currentStation || st === currentStation;
        }
        return st === currentStation;
    }

    function setAlertBoxVisible(box, visible) {
        if (!box) return;
        if (visible) {
            box.classList.remove('hidden');
            box.style.display = 'flex';
        } else {
            box.classList.add('hidden');
            box.style.display = 'none';
        }
    }

    async function countUnreviewedInPeriod() {
        const { start, end } = parsePeriodRangeFromText();
        const startDate = start.substring(0, 10);
        const endDate = end.substring(0, 10);
        const currentStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        const rows = await API.get('getTransactions', {
            startDate,
            endDate,
            isCtrl: '1'
        });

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

        // 只要其中一邊有標記「已覆核」、「已輸入SAP」或「不輸入SAP」，即視為已處理完成
        const unreviewed = inRangeNormal.filter(r => {
            const st = String(r.sap_status || '').trim();
            return !DONE_STATUS_SET.has(st);
        });

        return {
            unreviewedCount: unreviewed.length,
            startDate,
            endDate
        };
    }

    async function refreshHandoverReviewBanner() {
        const box = document.getElementById('handoverUnreviewedAlertBox');
        const textEl = document.getElementById('handoverUnreviewedText');
        const confirmBtn = document.getElementById('confirmHandoverBtn');
        if (!box || !textEl) return;

        if (confirmBtn) confirmBtn.disabled = false;

        try {
            const { unreviewedCount } = await countUnreviewedInPeriod();
            if (unreviewedCount > 0) {
                textEl.textContent = `⚠️ 交接統計區間內尚有 ${unreviewedCount} 筆管制藥紀錄尚未完成覆核／入 SAP（可先查看覆核清單時間區間與狀態，再決定是否前往覆核或作廢重新交班）。`;
                setAlertBoxVisible(box, true);
            } else {
                setAlertBoxVisible(box, false);
            }
        } catch (_) {
            setAlertBoxVisible(box, false);
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const box = document.getElementById('handoverUnreviewedAlertBox');
        setAlertBoxVisible(box, false);

        document.getElementById('goReviewUncheckedCtrlBtn')?.addEventListener('click', async () => {
            const { startDate, endDate } = await countUnreviewedInPeriod();
            window.jumpToCtrlHistoryUnreviewed?.({ startDate, endDate });
        });

        document.getElementById('confirmHandoverBtn')?.addEventListener('click', async (e) => {
            const { unreviewedCount, startDate, endDate } = await countUnreviewedInPeriod();
            if (unreviewedCount > 0) {
                e.preventDefault();
                e.stopImmediatePropagation();
                await refreshHandoverReviewBanner();
                const go = await Swal.fire({
                    icon: 'warning',
                    title: '尚有未完成紀錄',
                    text: `交接統計區間內仍有 ${unreviewedCount} 筆管制藥紀錄尚未完成覆核／入 SAP，請先處理後再封存。`,
                    showCancelButton: true,
                    confirmButtonText: '前往覆核',
                    cancelButtonText: '留在交接頁',
                    confirmButtonColor: '#dc3545'
                });
                if (go.isConfirmed) {
                    window.jumpToCtrlHistoryUnreviewed?.({ startDate, endDate });
                }
            }
        }, true);

        document.querySelectorAll('#mainTabs .nav-link, #createHandoverFromListBtn').forEach(el => {
            el.addEventListener('click', () => {
                setTimeout(refreshHandoverReviewBanner, 600);
            });
        });

        document.getElementById('updateToNowHandoverBtn')?.addEventListener('click', () => {
            setTimeout(refreshHandoverReviewBanner, 700);
        });
    });

    window.refreshHandoverReviewBanner = refreshHandoverReviewBanner;
})();
