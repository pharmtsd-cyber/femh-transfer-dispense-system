// js/duplicate_barcode_guard.js
(function () {
    const WORK_LABEL_MAP = {
        'transfer': '調撥作業',
        'ctrl-drug': '1-3級管藥調劑作業',
        'ctrl-return': '1-3級管藥退藥作業'
    };

    const sessionRecordedMap = new Map();
    const voidedIdsSet = new Set();

    function normalizeBarcode(raw) {
        return String(raw ?? '').trim().toUpperCase();
    }

    function getWorkStore(workKey) {
        const key = String(workKey || '').trim();
        if (!sessionRecordedMap.has(key)) {
            sessionRecordedMap.set(key, []);
        }
        return sessionRecordedMap.get(key);
    }

    function isVoidedRecord(rec) {
        if (!rec) return true;
        if (String(rec.record_status || '').trim() === '已作廢') return true;
        if (rec.id !== undefined && rec.id !== null && voidedIdsSet.has(String(rec.id))) return true;
        return false;
    }

    function extractRecordBarcode(rec) {
        if (!rec || isVoidedRecord(rec)) return '';
        const bc = rec.raw_barcode ?? rec.barcode ?? '';
        return normalizeBarcode(bc);
    }

    function collectCandidateRowsForWork(workKey) {
        const rows = [];
        const sessionList = getWorkStore(workKey);
        sessionList.forEach(item => {
            if (item && !isVoidedRecord(item)) rows.push(item);
        });

        const globalSources = [
            window.recentTransferList,
            window.transferHistoryList,
            window.ctrlRecentList,
            window.todayCtrlList,
            window.ctrlRetRecentList,
            window.todayCtrlRetList
        ];

        globalSources.forEach(src => {
            if (!Array.isArray(src)) return;
            src.forEach(item => {
                if (item && !isVoidedRecord(item)) rows.push(item);
            });
        });

        const tbodyIdsByWork = {
            'transfer': ['recentTwoDaysTransferBody'],
            'ctrl-drug': ['ctrlRecentList'],
            'ctrl-return': ['ctrlRetRecentList']
        };

        (tbodyIdsByWork[workKey] || []).forEach(tbodyId => {
            const tbody = document.getElementById(tbodyId);
            if (!tbody) return;
            tbody.querySelectorAll('tr[data-raw-barcode], tr[data-barcode]').forEach(tr => {
                const statusText = String(tr.getAttribute('data-record-status') || tr.textContent || '');
                if (statusText.includes('已作廢')) return;
                const bc = normalizeBarcode(tr.getAttribute('data-raw-barcode') || tr.getAttribute('data-barcode') || '');
                if (bc) {
                    rows.push({
                        id: tr.getAttribute('data-id') || '',
                        raw_barcode: bc,
                        drug_name: tr.getAttribute('data-drug-name') || '',
                        inv_code: tr.getAttribute('data-inv-code') || '',
                        record_status: '正常'
                    });
                }
            });
        });

        return rows;
    }

    window.markBarcodeRecordVoided = function (idOrBarcode) {
        const target = String(idOrBarcode ?? '').trim();
        if (!target) return;
        voidedIdsSet.add(target);
        const upperTarget = normalizeBarcode(target);
        sessionRecordedMap.forEach(list => {
            list.forEach(entry => {
                if (String(entry.id || '') === target || normalizeBarcode(entry.raw_barcode) === upperTarget) {
                    entry.record_status = '已作廢';
                }
            });
        });
    };

    window.recordDuplicateBarcodeSuccess = function (workKey, payload = {}) {
        const normBc = normalizeBarcode(payload.raw_barcode ?? payload.barcode ?? '');
        if (!normBc) return;
        const store = getWorkStore(workKey);
        store.push({
            id: payload.id ?? '',
            raw_barcode: normBc,
            inv_code: String(payload.inv_code || '').trim(),
            drug_name: String(payload.drug_name || '').trim(),
            record_status: '正常',
            recorded_at: Date.now()
        });
    };

    window.checkDuplicateBarcodeBeforeProceed = async function (workKey, rawBarcode, drugMeta = {}) {
        const normBc = normalizeBarcode(rawBarcode);
        if (!normBc) return true;

        const candidates = collectCandidateRowsForWork(workKey);
        const matched = candidates.find(r => extractRecordBarcode(r) === normBc);
        if (!matched) return true;

        const workLabel = WORK_LABEL_MAP[workKey] || workKey;
        const drugText = String(
            drugMeta.drug_name ||
            matched.drug_name ||
            drugMeta.inv_code ||
            matched.inv_code ||
            normBc
        ).trim();

        const res = await Swal.fire({
            icon: 'warning',
            title: '重複刷入相同條碼提醒',
            html: `
                <div class="text-start small">
                    <div class="mb-2">該藥品（<strong>${API.escapeHtml(drugText)}</strong>）已經於「<strong>${API.escapeHtml(workLabel)}</strong>」完成紀錄。</div>
                    <div class="text-muted font-monospace mb-2">條碼：${API.escapeHtml(normBc)}</div>
                    <div class="fw-bold text-danger">確認是否還需要再次輸入？</div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確定',
            cancelButtonText: '取消',
            focusCancel: true,
            confirmButtonColor: '#dc3545'
        });

        return Boolean(res.isConfirmed);
    };
})();
