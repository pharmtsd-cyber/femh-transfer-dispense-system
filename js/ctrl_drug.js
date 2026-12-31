// js/ctrl_drug.js
(function () {
    const ONLINE_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

    let ctrlRowsCache = [];
    let selectedCtrlDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedCtrlOperator = null;
    let selectedCtrlDrug = null;
    let isDispenseSubmitting = false;
    let isDispenseVoiding = false;
    let opActiveIdx = -1;
    let drugActiveIdx = -1;
    let ipdBatchQtyDraftMap = {}; // key: inv_code -> string

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTaipeiDateStr(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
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

    function sanitizeBarcodeText(raw) {
        if (window.BarcodeFastQueue?.sanitize) {
            return window.BarcodeFastQueue.sanitize(raw);
        }
        return String(raw || '').toUpperCase().replace(/[^A-Z0-9;*+\-/.:_()]/g, '').trim();
    }

    function parseCtrlBarcodeSafe(rawBarcode) {
        if (window.BarcodeFastQueue?.parseSegments) {
            return window.BarcodeFastQueue.parseSegments(rawBarcode);
        }
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        return {
            clean,
            parts,
            isBurstDuplicate: false,
            patientNo: parts[0] || '',
            codeCandidate: parts[1] || clean,
            orderNo: parts[2] || '',
            qtyCandidate: parts[3] || ''
        };
    }

    function isValidCalendarDate(yStr, mStr, dStr) {
        const y = Number(yStr);
        const m = Number(mStr);
        const d = Number(dStr);
        if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
    }

    function extractPrescribeDateFromBarcode(rawBarcode) {
        const { clean, parts } = parseCtrlBarcodeSafe(rawBarcode);
        if (!clean) return '';

        for (const seg of parts.slice(1)) {
            const mTs = seg.match(/^[A-Z](\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of parts.slice(1)) {
            const mDate = seg.match(/^[A-Z](\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarDate(mDate[1], mDate[2], mDate[3])) {
                return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
            }
        }
        return '';
    }

    function matchDuplicateCtrlBarcodeInRows(rows, targetBc) {
        const list = Array.isArray(rows) ? rows : [];
        const seenIds = new Set();
        for (const r of list) {
            if (!r) continue;
            const idKey = r.id !== undefined && r.id !== null ? String(r.id) : `${r.created_at || ''}__${r.raw_barcode || ''}`;
            if (seenIds.has(idKey)) continue;
            seenIds.add(idKey);

            if (r.record_status === '已作廢') continue;
            if (String(r.record_category || '').trim() !== '調劑') continue;
            const rowBc = sanitizeBarcodeText(r.raw_barcode || '').toUpperCase();
            if (rowBc && rowBc === targetBc) {
                return r;
            }
        }
        return null;
    }

    async function findDuplicateCtrlBarcodeRecord(rawBarcode) {
        const { clean: targetBc } = parseCtrlBarcodeSafe(rawBarcode);
        if (!targetBc) return null;

        const localPool = [
            ...(Array.isArray(ctrlRowsCache) ? ctrlRowsCache : []),
            ...(Array.isArray(window.todayCtrlList) ? window.todayCtrlList : [])
        ];
        const localHit = matchDuplicateCtrlBarcodeInRows(localPool, targetBc);
        if (localHit) return localHit;

        try {
            const remoteRows = await API.get('getTransactions', {
                startDate: getTaipeiDateStr(1),
                endDate: getTaipeiDateStr(0),
                category: '調劑',
                isCtrl: '1'
            });
            return matchDuplicateCtrlBarcodeInRows(remoteRows, targetBc);
        } catch (_) {
            return null;
        }
    }

    async function confirmDuplicateCtrlBarcodeOrBlock(rawBarcode, foundDrug) {
        const dupRow = await findDuplicateCtrlBarcodeRecord(rawBarcode);
        if (!dupRow) return true;

        const dupTime = toTaipeiTimeStr(dupRow.created_at || '') || '-';
        const dupOp = dupRow.operator_name || '-';
        const dupOrder = dupRow.prescribe_no || dupRow.return_no || '-';
        const dupStation = String(dupRow.station || '').trim();

        const ask = await Swal.fire({
            icon: 'warning',
            title: '同個條碼已刷入過',
            html: `
                <div class="text-start small">
                    <div class="mb-2 text-danger fw-bold">此條碼已存在於正常調劑紀錄中，預設阻擋輸入，請確認是否離開。</div>
                    <div class="mb-1"><strong>藥品：</strong>${API.escapeHtml(foundDrug?.inv_code || dupRow.inv_code || '')} - ${API.escapeHtml(foundDrug?.drug_name || dupRow.drug_name || '')}</div>
                    <div class="mb-1"><strong>前次時間：</strong><span class="font-monospace">${API.escapeHtml(dupTime)}</span>${dupStation ? `（${API.escapeHtml(dupStation)}）` : ''}</div>
                    <div class="mb-1"><strong>領藥號／操作人：</strong>${API.escapeHtml(dupOrder)} ／ ${API.escapeHtml(dupOp)}</div>
                    <div class="text-muted text-break"><strong>條碼：</strong><span class="font-monospace">${API.escapeHtml(rawBarcode)}</span></div>
                </div>
            `,
            showCancelButton: true,
            cancelButtonText: '離開',
            confirmButtonText: '仍要輸入',
            confirmButtonColor: '#dc3545',
            focusCancel: true,
            allowOutsideClick: false
        });

        return Boolean(ask.isConfirmed);
    }

    function getActiveCtrlDrugsOnly() {
        return (window.ctrlDrugDB || []).filter(d => d && (d.status === '可用' || d.status === '啟用'));
    }

    function getIpdScopedCtrlDrugsByPrefixes(prefixes = []) {
        const prefixList = (Array.isArray(prefixes) ? prefixes : [prefixes])
            .map(p => String(p || '').trim().toUpperCase())
            .filter(Boolean);

        return getActiveCtrlDrugsOnly()
            .filter(d => {
                const inv = String(d.inv_code || '').trim().toUpperCase();
                if (!prefixList.length) return true;
                return prefixList.some(px => inv.startsWith(px));
            })
            .sort((a, b) => String(a.inv_code || '').localeCompare(String(b.inv_code || ''), undefined, { numeric: true, sensitivity: 'base' }));
    }

    function getIpdBatchPrefixes(mode) {
        if (mode === 'BATCH_PO') return ['PO', 'PE'];
        if (mode === 'BATCH_PI') return ['PI'];
        return [];
    }

    function getCurrentStation() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function isStoreStation(st) {
        const s = String(st || '').trim();
        return s === '藥品管理組' || s === '藥庫';
    }

    function resolveDisplayQuantityInfo(r, { isReturnTab = false } = {}) {
        const rawNum = Number(r?.quantity ?? 0);
        const absQty = Math.abs(rawNum);
        const loginStation = getCurrentStation();
        const isTransfer = String(r?.record_category || '').trim() === '調撥' || String(r?.action_type || '').includes('調撥');

        if (isStoreStation(loginStation)) {
            return { text: String(absQty), isNegative: false };
        }

        if (isTransfer) {
            const outDept = String(r?.out_dept || '').trim();
            const inDept = String(r?.in_dept || '').trim();
            if (loginStation && outDept === loginStation && inDept !== loginStation) {
                return { text: `-${absQty}`, isNegative: true };
            }
            if (loginStation && inDept === loginStation && outDept !== loginStation) {
                return { text: `+${absQty}`, isNegative: false };
            }
        }

        if (isReturnTab && !isTransfer) {
            return { text: `+${absQty}`, isNegative: false };
        }

        if (rawNum < 0) {
            return { text: String(rawNum), isNegative: true };
        }
        return { text: rawNum > 0 ? `+${rawNum}` : '0', isNegative: false };
    }

    function isCtrlDrugForBalance(r) {
        if (!r) return false;
        if (Number(r.is_ctrl) === 1 || r.is_ctrl === true) return true;
        if (Number(r.is_ctrl) === 0 || r.is_ctrl === false) return false;
        const inv = String(r.inv_code || '').trim().toUpperCase();
        const pc = String(r.price_code || '').trim().toUpperCase();
        const ctrlLists = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        return ctrlLists.some(d =>
            (String(d?.inv_code || '').trim().toUpperCase() === inv) ||
            (pc && String(d?.price_code || '').trim().toUpperCase() === pc)
        );
    }

    function resolveBothSidesBalanceHtml(r) {
        if (!r || r.record_status === '已作廢') return '-';
        if (!isCtrlDrugForBalance(r)) return '-';

        const balMap =
            (typeof r.balances === 'object' && r.balances) ||
            (typeof r.balances_by_station === 'object' && r.balances_by_station) ||
            (typeof r.stationBalances === 'object' && r.stationBalances) ||
            null;

        const outDept = String(r.out_dept || '').trim();
        const inDept = String(r.in_dept || '').trim();
        const stName = String(r.station || '').trim();

        const pickBal = (dept) => {
            if (!dept || isStoreStation(dept)) return null;
            if (balMap) {
                const matchedKey = Object.keys(balMap).find(
                    k => String(k || '').trim().toUpperCase() === dept.toUpperCase()
                );
                if (matchedKey !== undefined && balMap[matchedKey] !== null && balMap[matchedKey] !== '') {
                    return balMap[matchedKey];
                }
            }
            if (dept === inDept && r.in_dept_balance !== undefined && r.in_dept_balance !== null && r.in_dept_balance !== '') {
                return r.in_dept_balance;
            }
            if (dept === stName && r.station_balance !== undefined && r.station_balance !== null && r.station_balance !== '') {
                return r.station_balance;
            }
            return null;
        };

        if (outDept && inDept && outDept !== inDept) {
            const outIsStore = isStoreStation(outDept);
            const inIsStore = isStoreStation(inDept);

            if (outIsStore && !inIsStore) {
                const inBal = pickBal(inDept);
                const inText = inBal !== null ? String(inBal) : '-';
                return `
                    <div class="small lh-sm">
                        <div><span class="text-muted">${API.escapeHtml(inDept)}：</span><strong class="text-primary">${API.escapeHtml(inText)}</strong></div>
                    </div>
                `;
            }

            if (inIsStore && !outIsStore) {
                const outBal = pickBal(outDept);
                const outText = outBal !== null ? String(outBal) : '-';
                return `
                    <div class="small lh-sm">
                        <div><span class="text-muted">${API.escapeHtml(outDept)}：</span><strong class="text-primary">${API.escapeHtml(outText)}</strong></div>
                    </div>
                `;
            }

            if (!outIsStore && !inIsStore) {
                const outBal = pickBal(outDept);
                const inBal = pickBal(inDept);
                const outText = outBal !== null ? String(outBal) : '-';
                const inText = inBal !== null ? String(inBal) : '-';
                return `
                    <div class="small lh-sm">
                        <div><span class="text-muted">${API.escapeHtml(outDept)}：</span><strong>${API.escapeHtml(outText)}</strong></div>
                        <div class="mt-1"><span class="text-muted">${API.escapeHtml(inDept)}：</span><strong class="text-primary">${API.escapeHtml(inText)}</strong></div>
                    </div>
                `;
            }

            return '-';
        }

        const targetSingle = !isStoreStation(stName)
            ? stName
            : (!isStoreStation(inDept) ? inDept : (!isStoreStation(outDept) ? outDept : ''));

        if (!targetSingle) return '-';

        const singleBal = pickBal(targetSingle);
        if (singleBal !== null) {
            return API.escapeHtml(String(singleBal));
        }
        return '-';
    }

    function getSelectedCtrlActionType() {
        return String(document.getElementById('ctrlActionType')?.value || '').trim();
    }

    function getIpdSpecialMode() {
        if (getCurrentStation() !== '住院藥局') return 'NONE';
        const act = getSelectedCtrlActionType();
        if (act === '藥車過帳') return 'BATCH_PO';
        if (act === '核發管針') return 'BATCH_PI';
        if (act === '管針調還') return 'PI_RETURN_MANUAL';
        return 'NONE';
    }

    function findActiveCtrlDrugByCodeOrBarcode(rawBarcode) {
        const { clean, parts, codeCandidate } = parseCtrlBarcodeSafe(rawBarcode);
        const candidates = Array.from(new Set([
            codeCandidate,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const activeCtrlList = getActiveCtrlDrugsOnly();

        for (const cand of candidates) {
            const byBarcode = activeCtrlList.find(d =>
                Array.isArray(d.barcodes) && d.barcodes.some(b => sanitizeBarcodeText(b.barcode || '') === cand)
            );
            if (byBarcode) return byBarcode;

            const exact = activeCtrlList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === cand ||
                String(d.price_code || '').trim().toUpperCase() === cand
            );
            if (exact) return exact;

            const convertedInv = ('P' + cand.replace(/\*/g, '8').replace(/\+/g, '9')).toUpperCase();
            const byConverted = activeCtrlList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === convertedInv
            );
            if (byConverted) return byConverted;
        }

        return null;
    }

    function isInAllMasterNonCtrl(rawBarcode) {
        const { clean, parts, codeCandidate } = parseCtrlBarcodeSafe(rawBarcode);
        const candidates = Array.from(new Set([
            codeCandidate,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        return (window.realDrugDB || []).some(d => {
            const inv = String(d.inv_code || '').trim().toUpperCase();
            const pc = String(d.price_code || '').trim().toUpperCase();
            return candidates.some(c => c === inv || (pc && c === pc));
        });
    }

    function isTransferRecord(r) {
        return String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥');
    }

    function isCtrlRecord(r) {
        if (Number(r.is_ctrl) === 1) return true;
        if (Number(r.is_ctrl) === 0) return false;
        const inv = String(r.inv_code || '').trim().toUpperCase();
        const pc = String(r.price_code || '').trim().toUpperCase();
        return (window.allCtrlDrugsDB || []).some(d =>
            (d.inv_code || '').toUpperCase() === inv ||
            (pc && (d.price_code || '').toUpperCase() === pc)
        );
    }

    function isRelatedCtrlTransfer(r, station) {
        if (!isTransferRecord(r) || !isCtrlRecord(r)) return false;
        if (!station) return true;
        const st = String(r.station || '').trim();
        const outD = String(r.out_dept || '').trim();
        const inD = String(r.in_dept || '').trim();
        return outD === station || inD === station || st === station;
    }

    function isLockedByAuditOrSap(r) {
        if (!r) return false;
        const revSt = String(r?.review_status || '').trim();
        const sapSt = String(r?.sap_status || '').trim();
        return revSt === '已覆核' || revSt === '異常' || sapSt === '已入SAP' || sapSt === '未入SAP';
    }

    function renderActionCellWithSapGuard(r, voidFnName) {
        if (r.record_status === '已作廢') {
            const voidDt = toTaipeiTimeStr(r.updated_at || '');
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(voidDt)}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`;
        }

        if (isLockedByAuditOrSap(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const revSt = String(r.review_status || '').trim();
            const label = (sapSt === '已入SAP' || sapSt === '未入SAP') ? sapSt : revSt;
            const cls = (label === '已入SAP' || label === '已覆核') ? 'bg-success' : 'bg-warning text-dark';
            const note = String((sapSt ? r.sap_reason : r.review_reason) || '').trim();
            return `
                <div><span class="badge ${cls}">${API.escapeHtml(label)}</span></div>
                ${note ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
            `;
        }

        return `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="${voidFnName}('${escapeJsSingleQuote(r.id)}')">作廢</button>`;
    }

    function formatWorkItemCell(r) {
        if (isTransferRecord(r)) {
            const outHtml = window.renderUnitBadgeHtml ? window.renderUnitBadgeHtml(r.out_dept) : API.escapeHtml(r.out_dept || '-');
            const inHtml = window.renderUnitBadgeHtml ? window.renderUnitBadgeHtml(r.in_dept) : API.escapeHtml(r.in_dept || '-');
            return `<span class="badge bg-primary">調撥</span><div class="small mt-1">${outHtml} → ${inHtml}</div>`;
        }
        return API.escapeHtml(r.action_type || '調劑');
    }

    function formatOrderNo(r) {
        const isReturn = String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
        const val = isReturn
            ? (r.return_no || r.prescribe_no || '')
            : (r.prescribe_no || r.return_no || '');
        return String(val || '').trim() || '-';
    }

    function formatPatientNo(r) {
        return String(r.patient_no || '').trim() || '-';
    }

    function formatNonTodayPrescribeDateHtml(r) {
        const todayStr = getTaipeiDateStr(0);
        const pDate = String(r.prescribe_date || '').trim();
        if (!pDate || pDate === todayStr) return '';
        return `<div class="mt-1"><span class="badge bg-info text-dark">處方：${API.escapeHtml(pDate)}</span></div>`;
    }

    function syncDefaultCtrlOperator() {
        const empId = (window.currentUser?.empId || '').trim();
        const name = (window.currentUser?.name || '').trim();
        const inp = document.getElementById('ctrlOperatorSearchInput');
        const disp = document.getElementById('ctrlOperatorDisplay');

        if (window.workMode === 'public') {
            selectedCtrlOperator = null;
            if (inp) inp.value = '';
            if (disp) disp.textContent = '公用機台模式：請輸入員編或姓名';
        } else {
            selectedCtrlOperator = empId ? { empId, name } : null;
            if (inp) inp.value = empId ? `${name} (${empId})` : '';
            if (disp) disp.textContent = empId ? `目前操作藥師：${name} (${empId})` : '';
        }
    }

    window.applyCtrlWorkModeChange = syncDefaultCtrlOperator;

    function resetPublicCtrlOperatorAndFocus() {
        if (window.workMode !== 'public') return false;
        selectedCtrlOperator = null;
        opActiveIdx = -1;
        const inp = document.getElementById('ctrlOperatorSearchInput');
        const list = document.getElementById('ctrl-operator-autocomplete-list');
        const disp = document.getElementById('ctrlOperatorDisplay');
        if (inp) inp.value = '';
        if (list) list.innerHTML = '';
        if (disp) disp.textContent = '公用機台模式：請輸入員編或姓名';
        setTimeout(() => {
            inp?.focus();
            inp?.select?.();
        }, 40);
        return true;
    }

    function advanceFocusAfterPublicOperatorPicked() {
        if (window.workMode !== 'public') return;
        const mode = getIpdSpecialMode();
        if (mode === 'BATCH_PO' || mode === 'BATCH_PI') {
            const filterInp = document.getElementById('ctrlIpdBatchFilterInput');
            const firstQtyInp = document.querySelector('#ctrlIpdBatchListBody .ipd-batch-qty-input');
            setTimeout(() => {
                if (filterInp && !filterInp.closest('.hidden')) {
                    filterInp.focus();
                } else {
                    firstQtyInp?.focus();
                }
            }, 0);
            return;
        }

        const isManual = mode === 'PI_RETURN_MANUAL' || Boolean(document.getElementById('ctrlModeManual')?.checked);
        if (isManual) {
            const drugInp = document.getElementById('ctrlDrugSearchInput');
            setTimeout(() => {
                drugInp?.focus();
                if (mode === 'PI_RETURN_MANUAL') {
                    renderPiReturnMatches(drugInp?.value || '');
                }
            }, 0);
        } else {
            const barInp = document.getElementById('ctrlBarcodeInput');
            setTimeout(() => {
                barInp?.focus();
                barInp?.select?.();
            }, 0);
        }
    }

    let defaultCtrlActionType = '';

    function ensureCtrlWorkItemAlertEl() {
        const sel = document.getElementById('ctrlActionType');
        if (!sel) return null;
        let alertEl = document.getElementById('ctrlWorkItemMismatchAlert');
        if (!alertEl) {
            alertEl = document.createElement('div');
            alertEl.id = 'ctrlWorkItemMismatchAlert';
            alertEl.className = 'small text-danger fw-bold mt-1 hidden';
            alertEl.style.color = '#c2410c';
            sel.parentElement?.appendChild(alertEl);
        }
        return alertEl;
    }

    function checkCtrlWorkItemAlert() {
        const sel = document.getElementById('ctrlActionType');
        const alertEl = ensureCtrlWorkItemAlertEl();
        if (!sel || !alertEl) return;

        const cur = (sel.value || '').trim();
        if (cur === '管針調還') {
            alertEl.textContent = '';
            alertEl.classList.add('hidden');
            return;
        }

        if (defaultCtrlActionType && cur && cur !== defaultCtrlActionType) {
            alertEl.textContent = `⚠️ 目前選擇「${cur}」，與預設工作項目「${defaultCtrlActionType}」不符`;
            alertEl.classList.remove('hidden');
        } else {
            alertEl.textContent = '';
            alertEl.classList.add('hidden');
        }
    }

    async function renderIpdBatchTable(prefixes) {
        const tbody = document.getElementById('ctrlIpdBatchListBody');
        if (!tbody) return;

        const prefixList = Array.isArray(prefixes) ? prefixes : [prefixes];
        const prefixLabel = prefixList.join('、');
        const station = getCurrentStation();
        const kw = String(document.getElementById('ctrlIpdBatchFilterInput')?.value || '').trim().toUpperCase();
        const list = getIpdScopedCtrlDrugsByPrefixes(prefixList).filter(d => {
            if (!kw) return true;
            return (d.inv_code || '').toUpperCase().includes(kw) ||
                (d.price_code || '').toUpperCase().includes(kw) ||
                (d.drug_name || '').toUpperCase().includes(kw);
        });

        let balMap = {};
        try {
            const balRes = await API.get('getCtrlRealtimeBalances', { station });
            balMap = balRes?.balances || {};
        } catch (_) {
            balMap = {};
        }

        if (!list.length) {
            tbody.innerHTML = `<tr><td colspan="5" class="text-muted py-3">查無符合「${API.escapeHtml(prefixLabel)}」開頭的啟用管制藥品項</td></tr>`;
            return;
        }

        tbody.innerHTML = list.map((d, idx) => {
            const invKey = String(d.inv_code || '').trim().toUpperCase();
            const balVal = Object.prototype.hasOwnProperty.call(balMap, invKey)
                ? Number(balMap[invKey] ?? 0)
                : Number(balMap[Object.keys(balMap).find(k => k.toUpperCase() === invKey) || ''] ?? 0);
            const draftVal = ipdBatchQtyDraftMap[invKey] ?? '';

            return `
                <tr>
                    <td>${idx + 1}</td>
                    <td class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</td>
                    <td class="text-start">${API.escapeHtml(d.drug_name)}</td>
                    <td class="font-monospace fw-bold text-primary">${balVal}</td>
                    <td>
                        <input type="number"
                            min="1"
                            step="1"
                            class="form-control form-control-sm text-center font-monospace ipd-batch-qty-input"
                            style="width: 110px; margin: 0 auto;"
                            data-inv="${API.escapeHtml(d.inv_code)}"
                            value="${API.escapeHtml(String(draftVal))}"
                            placeholder="正整數">
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.ipd-batch-qty-input').forEach(inp => {
            inp.addEventListener('input', () => {
                const key = String(inp.getAttribute('data-inv') || '').trim().toUpperCase();
                ipdBatchQtyDraftMap[key] = inp.value;
            });
        });
    }

    function setCtrlStandardInputControlsHidden(hidden) {
        const modeBarRadio = document.getElementById('ctrlModeBarcode');
        const modeManRadio = document.getElementById('ctrlModeManual');

        [modeBarRadio, modeManRadio].forEach((el) => {
            if (!el) return;
            const group = el.closest('.btn-group, .form-check-inline, [role="group"], label');
            if (group) {
                group.classList.toggle('hidden', hidden);
            } else {
                el.classList.toggle('hidden', hidden);
            }
        });

        if (modeBarRadio && modeManRadio) {
            let cur = modeBarRadio.parentElement;
            while (cur && cur !== document.body) {
                if (cur.contains(modeManRadio) && cur.tagName !== 'FORM') {
                    const hasOtherMainForm = cur.querySelector('#ctrlActionType, #ctrlOperatorSearchInput');
                    if (!hasOtherMainForm && cur.children.length <= 4) {
                        cur.classList.toggle('hidden', hidden);
                        break;
                    }
                }
                cur = cur.parentElement;
            }
        }
    }

    function setCtrlReturnExtraFieldsHidden(hidden) {
        ['ctrlManualPatientNo', 'ctrlManualPrescribeNo', 'ctrlManualPrescribeDate'].forEach((id) => {
            const inp = document.getElementById(id);
            if (!inp) return;
            const wrap = inp.closest('.col-md-3, .col-md-4, .col-sm-6, .col, .mb-2, .mb-3, .form-group');
            if (wrap) {
                wrap.classList.toggle('hidden', hidden);
            } else {
                inp.classList.toggle('hidden', hidden);
            }
        });
    }

    function renderPiReturnMatches(queryStr = '') {
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        const drugList = document.getElementById('ctrl-autocomplete-list');
        if (!drugInp || !drugList) return;

        const q = String(queryStr || '').trim().toUpperCase();
        const pool = getIpdScopedCtrlDrugsByPrefixes(['PI']);
        const matches = q
            ? pool.filter(d =>
                (d.price_code || '').toUpperCase().includes(q) ||
                (d.inv_code || '').toUpperCase().includes(q) ||
                (d.drug_name || '').toUpperCase().includes(q)
            )
            : pool;

        drugList.innerHTML = '';
        drugActiveIdx = -1;

        matches.slice(0, 30).forEach((d, idx) => {
            const div = document.createElement('div');
            div.className = 'autocomplete-item p-2 border-bottom';
            div.style.cursor = 'pointer';
            div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong>｜${API.escapeHtml(d.drug_name)}`;
            div.addEventListener('click', () => selectCtrlDrugItem(d, drugInp, drugList));
            div.addEventListener('mouseenter', () => {
                drugActiveIdx = idx;
                highlightAutocomplete(drugList, drugActiveIdx);
            });
            drugList.appendChild(div);
        });

        if (matches.length) {
            drugActiveIdx = 0;
            highlightAutocomplete(drugList, 0);
        }
    }

    function resetManualDispenseFields() {
        selectedCtrlDrug = null;
        drugActiveIdx = -1;
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        const drugList = document.getElementById('ctrl-autocomplete-list');
        const qtyInp = document.getElementById('ctrlManualQtyInput');
        const patInp = document.getElementById('ctrlManualPatientNo');
        const preInp = document.getElementById('ctrlManualPrescribeNo');
        const dateInp = document.getElementById('ctrlManualPrescribeDate');
        if (drugInp) drugInp.value = '';
        if (drugList) drugList.innerHTML = '';
        if (qtyInp) qtyInp.value = '';
        if (patInp) patInp.value = '';
        if (preInp) preInp.value = '';
        if (dateInp) dateInp.value = getTaipeiDateStr(0);
        document.getElementById('ctrlManualQtySection')?.classList.add('hidden');
    }

    function resetDrugSearchInputAndFocus() {
        resetManualDispenseFields();
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        setTimeout(() => {
            drugInp?.focus();
            if (getIpdSpecialMode() === 'PI_RETURN_MANUAL') {
                renderPiReturnMatches('');
            }
        }, 0);
    }

    function ensureCtrlDrugResetBtn() {
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        if (!drugInp) return null;

        let btn = document.getElementById('ctrlResetDrugBtn')
            || drugInp.parentElement?.querySelector('button[id*="ResetDrug"], button[id*="ClearDrug"]');

        if (!btn) {
            const parent = drugInp.parentElement;
            if (!parent) return null;

            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'ctrlResetDrugBtn';
            btn.className = 'btn btn-outline-secondary flex-shrink-0';
            btn.textContent = '重選';
            btn.title = '清除藥品並重新搜尋';

            if (parent.classList.contains('input-group')) {
                parent.appendChild(btn);
            } else {
                const rowWrap = document.createElement('div');
                rowWrap.style.display = 'flex';
                rowWrap.style.alignItems = 'center';
                rowWrap.style.gap = '8px';
                rowWrap.style.width = '100%';
                drugInp.style.flex = '1 1 auto';
                parent.insertBefore(rowWrap, drugInp);
                rowWrap.appendChild(drugInp);
                rowWrap.appendChild(btn);
            }
        }

        if (btn.dataset.boundReset !== '1') {
            btn.dataset.boundReset = '1';
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                resetDrugSearchInputAndFocus();
            });
        }
        return btn;
    }

    function syncWorkItemFormLayout() {
        ensureCtrlDrugResetBtn();

        const mode = getIpdSpecialMode();
        const batchSec = document.getElementById('ctrlIpdBatchSection');
        const barcodeSec = document.getElementById('ctrlBarcodeSection');
        const manualSec = document.getElementById('ctrlManualSection');
        const modeBarcodeRadio = document.getElementById('ctrlModeBarcode');
        const modeManualRadio = document.getElementById('ctrlModeManual');
        const titleEl = document.getElementById('ctrlIpdBatchTitle');
        const subHintEl = document.getElementById('ctrlIpdBatchSubHint');
        const drugInp = document.getElementById('ctrlDrugSearchInput');

        if (mode === 'BATCH_PO' || mode === 'BATCH_PI') {
            setCtrlStandardInputControlsHidden(true);
            setCtrlReturnExtraFieldsHidden(false);
            batchSec?.classList.remove('hidden');
            barcodeSec?.classList.add('hidden');
            manualSec?.classList.add('hidden');

            const isPo = mode === 'BATCH_PO';
            if (titleEl) {
                titleEl.textContent = isPo ? '💊 藥車過帳' : '💉 核發管針';
            }
            if (subHintEl) {
                subHintEl.textContent = '填寫正整數後按「批次完成送出」一次建立各筆紀錄';
            }
            renderIpdBatchTable(getIpdBatchPrefixes(mode));
            return;
        }

        batchSec?.classList.add('hidden');

        if (mode === 'PI_RETURN_MANUAL') {
            setCtrlStandardInputControlsHidden(true);
            setCtrlReturnExtraFieldsHidden(true);
            if (modeManualRadio) modeManualRadio.checked = true;
            if (modeBarcodeRadio) modeBarcodeRadio.checked = false;
            barcodeSec?.classList.add('hidden');
            manualSec?.classList.remove('hidden');

            if (selectedCtrlDrug && !String(selectedCtrlDrug.inv_code || '').toUpperCase().startsWith('PI')) {
                resetManualDispenseFields();
            }
            if (drugInp) {
                drugInp.placeholder = '僅限管制藥針劑 (PI開頭)，點選或輸入關鍵字篩選...';
            }
            const pDateEl = document.getElementById('ctrlManualPrescribeDate');
            if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
        } else {
            setCtrlStandardInputControlsHidden(false);
            setCtrlReturnExtraFieldsHidden(false);
            if (drugInp) {
                drugInp.placeholder = '輸入批價碼、藥品代碼或藥品名稱...';
            }
            if (modeBarcodeRadio) modeBarcodeRadio.checked = true;
            if (modeManualRadio) modeManualRadio.checked = false;
            barcodeSec?.classList.remove('hidden');
            manualSec?.classList.add('hidden');
        }
    }

    async function populateCtrlWorkItems(forceResetToDefault = true) {
        const station = getCurrentStation();
        const sel = document.getElementById('ctrlActionType');
        if (!sel) return;
        const prevVal = sel.value;
        try {
            const items = await API.get('getCtrlWorkItems', { station, tabType: '調劑' });
            const list = Array.isArray(items) && items.length ? items : [{ item_name: '線上調劑' }];
            sel.innerHTML = list.map(it =>
                `<option value="${API.escapeHtml(it.item_name)}">${API.escapeHtml(it.item_name)}</option>`
            ).join('');
            defaultCtrlActionType = list[0]?.item_name || '線上調劑';
        } catch (_) {
            sel.innerHTML = '<option value="線上調劑">線上調劑</option>';
            defaultCtrlActionType = '線上調劑';
        }

        if (!forceResetToDefault && prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
            sel.value = prevVal;
        } else {
            sel.value = defaultCtrlActionType;
        }
        checkCtrlWorkItemAlert();
        syncWorkItemFormLayout();
    }

    function renderCtrlDispenseRow(r) {
        const isVoid = r.record_status === '已作廢';
        const tpDt = toTaipeiTimeStr(r.created_at);
        const timePart = tpDt.split(' ')[1] || tpDt;
        const qtyInfo = resolveDisplayQuantityInfo(r, { isReturnTab: false });
        const qtyCls = qtyInfo.isNegative ? 'text-danger' : 'text-success';
        const balHtml = resolveBothSidesBalanceHtml(r);

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const actHtml = renderActionCellWithSapGuard(r, 'voidCtrlDispenseRecord');

        return `
            <tr data-id="${API.escapeHtml(String(r.id ?? ''))}" data-raw-barcode="${API.escapeHtml(String(r.raw_barcode || ''))}" data-inv-code="${API.escapeHtml(String(r.inv_code || ''))}" data-drug-name="${API.escapeHtml(String(r.drug_name || ''))}" data-record-status="${API.escapeHtml(String(r.record_status || '正常'))}" class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(tpDt)}">${API.escapeHtml(timePart)}</td>
                <td>${formatWorkItemCell(r)}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                    ${nonTodayBadge}
                </td>
                <td class="font-monospace small">${API.escapeHtml(orderNo)}</td>
                <td class="font-monospace small">${API.escapeHtml(patientNo)}</td>
                <td class="fw-bold ${qtyCls}">${API.escapeHtml(qtyInfo.text)}</td>
                <td>${balHtml}</td>
                <td>${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>${actHtml}</td>
            </tr>
        `;
    }

    function renderCtrlDispenseTable() {
        const tbody = document.getElementById('ctrlRecentList');
        const badge = document.getElementById('ctrlDayDateBadge');
        const countBadge = document.getElementById('ctrlQueueCount');
        if (!tbody) return;

        const todayStr = getTaipeiDateStr(0);
        const targetDate = getTaipeiDateStr(selectedCtrlDayOffset);
        if (badge) badge.textContent = targetDate;

        const kw = (document.getElementById('ctrlFilterInput')?.value || '').trim().toUpperCase();

        const rows = (ctrlRowsCache || []).filter(r => {
            const dStr = toTaipeiTimeStr(r.created_at).substring(0, 10);
            if (dStr !== targetDate) return false;
            if (!kw) return true;
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.action_type || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''} ${r.record_status || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''}`.toUpperCase();
            return hay.includes(kw);
        });

        if (countBadge) countBadge.textContent = `${rows.length} 筆`;

        tbody.innerHTML = rows.map(r => renderCtrlDispenseRow(r)).join('')
            || `<tr><td colspan="10" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無管藥調劑或相關調撥紀錄</td></tr>`;
    }

    window.todayCtrlList = [];

    window.loadTodayCtrlList = async function () {
        const station = getCurrentStation();
        const startDate = getTaipeiDateStr(1);
        const endDate = getTaipeiDateStr(0);
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '全部',
                isCtrl: '1'
            });
            ctrlRowsCache = (Array.isArray(rows) ? rows : []).filter(r => {
                if (!isCtrlRecord(r)) return false;
                const isDispense = (!station || (r.station || '').trim() === station)
                    && !isTransferRecord(r)
                    && !String(r.action_type || '').includes('退藥')
                    && Number(r.quantity || 0) <= 0;
                return isDispense || isRelatedCtrlTransfer(r, station);
            });
            window.todayCtrlList = ctrlRowsCache;
            renderCtrlDispenseTable();
        } catch (err) {
            console.warn('載入管藥調劑紀錄失敗:', err);
        }
    };

    window.voidCtrlDispenseRecord = async function (id) {
        if (isDispenseVoiding) return;
        const target = ctrlRowsCache.find(r => String(r.id) === String(id));
        if (target && isLockedByAuditOrSap(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已有覆核或 SAP 處理進度，不可作廢', 'warning');
            return;
        }

        isDispenseVoiding = true;
        try {
            if (typeof window.voidTransactionWithAuth === 'function') {
                await window.voidTransactionWithAuth(id, async () => {
                    window.markBarcodeRecordVoided?.(id);
                    if (target?.raw_barcode) window.markBarcodeRecordVoided?.(target.raw_barcode);
                    await window.loadTodayCtrlList();
                });
                return;
            }

            const ask = await Swal.fire({
                title: '作廢管藥紀錄',
                input: 'text',
                inputLabel: '作廢理由',
                inputValue: '輸入錯誤',
                showCancelButton: true,
                confirmButtonText: '確認作廢',
                cancelButtonText: '取消',
                confirmButtonColor: '#dc3545'
            });
            if (!ask.isConfirmed) return;

            await API.post('updateTransactionStatus', {
                id,
                mode: 'void',
                reason: (ask.value || '').trim() || '輸入錯誤',
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            window.markBarcodeRecordVoided?.(id);
            if (target?.raw_barcode) window.markBarcodeRecordVoided?.(target.raw_barcode);
            await window.loadTodayCtrlList();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        } finally {
            isDispenseVoiding = false;
        }
    };

    async function submitCtrlDispense({ drug, qty, inputMode, rawBarcode = '', prescribeDate = '', patientNo = '', prescribeNo = '' }) {
        if (isDispenseSubmitting) return false;
        const unlocked = await window.ensureCtrlOperationUnlocked?.('1-3級管藥調劑');
        if (unlocked === false) return false;

        const station = getCurrentStation();
        const actionType = document.getElementById('ctrlActionType')?.value || '線上調劑';
        const remark = (document.getElementById('ctrlRemarkInput')?.value || '').trim();
        const absQty = Math.abs(parseInt(qty, 10));
        const resolvedPrescribeDate = prescribeDate || (inputMode === '條碼' ? getTaipeiDateStr(0) : '');

        if (!selectedCtrlOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('ctrlOperatorSearchInput')?.focus();
            return false;
        }
        if (!drug?.inv_code || isNaN(absQty) || absQty <= 0) {
            await Swal.fire('資料不完整', '請選擇管制藥並輸入大於 0 的調劑數量', 'warning');
            return false;
        }

        const qtyInp = document.getElementById('ctrlManualQtyInput');
        isDispenseSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;

        let succeeded = false;
        try {
            const createdRes = await API.post('createTransaction', {
                record_category: '調劑',
                station,
                action_type: actionType,
                is_ctrl: 1,
                price_code: drug.price_code || '',
                inv_code: drug.inv_code,
                drug_name: drug.drug_name || '',
                quantity: -absQty,
                input_mode: inputMode,
                raw_barcode: rawBarcode,
                prescribe_date: resolvedPrescribeDate,
                patient_no: patientNo || '',
                prescribe_no: prescribeNo || '',
                operator_id: selectedCtrlOperator.empId,
                operator_name: selectedCtrlOperator.name,
                remark
            });

            if (inputMode === '條碼' && rawBarcode) {
                window.recordDuplicateBarcodeSuccess?.('ctrl-drug', {
                    id: createdRes?.id ?? '',
                    raw_barcode: rawBarcode,
                    inv_code: drug.inv_code,
                    drug_name: drug.drug_name || ''
                });
            }

            checkCtrlWorkItemAlert();
            await window.loadTodayCtrlList();
            succeeded = true;
        } finally {
            isDispenseSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
        }

        if (succeeded) {
            const isPublicReset = resetPublicCtrlOperatorAndFocus();
            if (!isPublicReset && inputMode === '條碼') {
                const barInp = document.getElementById('ctrlBarcodeInput');
                if (barInp) {
                    barInp.value = '';
                    setTimeout(() => { barInp.focus(); }, 0);
                }
            }
            return { succeeded: true, isPublicReset };
        }
        return false;
    }

    async function submitIpdBatchDispense() {
        if (isDispenseSubmitting) return;
        const mode = getIpdSpecialMode();
        if (mode !== 'BATCH_PO' && mode !== 'BATCH_PI') return;

        const unlocked = await window.ensureCtrlOperationUnlocked?.('1-3級管藥調劑');
        if (unlocked === false) return;

        const station = getCurrentStation();
        const actionType = getSelectedCtrlActionType();
        const remark = (document.getElementById('ctrlRemarkInput')?.value || '').trim();
        const todayStr = getTaipeiDateStr(0);
        const prefixes = getIpdBatchPrefixes(mode);
        const prefixLabel = prefixes.join('、');
        const scopedDrugs = getIpdScopedCtrlDrugsByPrefixes(prefixes);

        if (!selectedCtrlOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('ctrlOperatorSearchInput')?.focus();
            return;
        }

        const selectedItems = [];
        for (const d of scopedDrugs) {
            const invKey = String(d.inv_code || '').trim().toUpperCase();
            const rawStr = String(ipdBatchQtyDraftMap[invKey] ?? '').trim();
            if (!rawStr || rawStr === '0') continue;

            if (!/^\d+$/.test(rawStr)) {
                await Swal.fire('數量格式錯誤', `${d.inv_code}（${d.drug_name}）請輸入正整數`, 'warning');
                return;
            }
            const numQty = parseInt(rawStr, 10);
            if (isNaN(numQty) || numQty <= 0) {
                await Swal.fire('數量格式錯誤', `${d.inv_code}（${d.drug_name}）數量必須大於 0`, 'warning');
                return;
            }
            selectedItems.push({ drug: d, qty: numQty });
        }

        if (!selectedItems.length) {
            await Swal.fire('尚未輸入數量', `請至少在一個「${prefixLabel}」開頭品項輸入大於 0 的正整數`, 'warning');
            return;
        }

        let balMap = {};
        try {
            const balRes = await API.get('getCtrlRealtimeBalances', { station });
            balMap = balRes?.balances || {};
        } catch (err) {
            await Swal.fire('查詢結存失敗', err.message || '無法取得即時結存量', 'error');
            return;
        }

        for (const item of selectedItems) {
            const invKey = String(item.drug.inv_code || '').trim().toUpperCase();
            const matchedKey = Object.keys(balMap).find(k => k.toUpperCase() === invKey);
            const availableBalance = matchedKey ? Number(balMap[matchedKey] ?? 0) : 0;
            if (item.qty > availableBalance) {
                await Swal.fire(
                    '超過即時結存量',
                    `${item.drug.inv_code}（${item.drug.drug_name || ''}）目前即時結存為 ${availableBalance}，輸入數量 ${item.qty} 已超過可用結存，已取消本次批次送出。`,
                    'warning'
                );
                return;
            }
        }

        isDispenseSubmitting = true;
        const submitBtn = document.getElementById('ctrlIpdBatchSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;

        try {
            for (const item of selectedItems) {
                await API.post('createTransaction', {
                    record_category: '調劑',
                    station,
                    action_type: actionType,
                    is_ctrl: 1,
                    price_code: item.drug.price_code || '',
                    inv_code: item.drug.inv_code,
                    drug_name: item.drug.drug_name || '',
                    quantity: -item.qty,
                    input_mode: '批次手動',
                    raw_barcode: '',
                    prescribe_date: todayStr,
                    patient_no: '',
                    prescribe_no: '',
                    operator_id: selectedCtrlOperator.empId,
                    operator_name: selectedCtrlOperator.name,
                    remark
                });
            }

            ipdBatchQtyDraftMap = {};
            await renderIpdBatchTable(prefixes);
            checkCtrlWorkItemAlert();
            await window.loadTodayCtrlList();
            resetPublicCtrlOperatorAndFocus();

            await Swal.fire({
                icon: 'success',
                title: `已完成 ${selectedItems.length} 筆「${actionType}」紀錄`,
                timer: 1300,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('批次送出失敗', err.message || '寫入失敗', 'error');
        } finally {
            isDispenseSubmitting = false;
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    function highlightAutocomplete(listEl, activeIdx) {
        if (!listEl) return;
        const items = Array.from(listEl.querySelectorAll('.autocomplete-item'));
        items.forEach((el, idx) => {
            const active = idx === activeIdx;
            el.classList.toggle('active', active);
            el.style.backgroundColor = active ? '#e7f1ff' : '';
            if (active) el.scrollIntoView({ block: 'nearest' });
        });
    }

    function selectCtrlDrugItem(d, drugInp, drugList) {
        selectedCtrlDrug = d;
        drugActiveIdx = -1;
        if (drugInp) drugInp.value = `${d.inv_code} - ${d.drug_name}`;
        if (drugList) drugList.innerHTML = '';
        const sel = document.getElementById('ctrlManualSelectedDrug');
        if (sel) sel.textContent = `${d.inv_code} - ${d.drug_name}`;
        const pDateEl = document.getElementById('ctrlManualPrescribeDate');
        if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
        document.getElementById('ctrlManualQtySection')?.classList.remove('hidden');

        if (getIpdSpecialMode() === 'PI_RETURN_MANUAL') {
            document.getElementById('ctrlManualQtyInput')?.focus();
        } else {
            document.getElementById('ctrlManualPatientNo')?.focus();
        }
    }

    window.initCtrlDrugSection = function () {
        const station = getCurrentStation();
        const stBadge = document.getElementById('ctrlStationDisplay');
        if (stBadge && station) stBadge.textContent = station;
        ensureCtrlDrugResetBtn();
        syncDefaultCtrlOperator();
        populateCtrlWorkItems(true);
        window.loadTodayCtrlList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        const drugList = document.getElementById('ctrl-autocomplete-list');

        ensureCtrlDrugResetBtn();

        document.getElementById('ctrlActionType')?.addEventListener('change', () => {
            checkCtrlWorkItemAlert();
            syncWorkItemFormLayout();
        });

        document.getElementById('ctrlIpdBatchFilterInput')?.addEventListener('input', () => {
            const mode = getIpdSpecialMode();
            if (mode === 'BATCH_PO' || mode === 'BATCH_PI') {
                renderIpdBatchTable(getIpdBatchPrefixes(mode));
            }
        });

        document.getElementById('ctrlIpdBatchClearBtn')?.addEventListener('click', () => {
            ipdBatchQtyDraftMap = {};
            const mode = getIpdSpecialMode();
            if (mode === 'BATCH_PO' || mode === 'BATCH_PI') {
                renderIpdBatchTable(getIpdBatchPrefixes(mode));
            }
        });

        document.getElementById('ctrlIpdBatchSubmitBtn')?.addEventListener('click', submitIpdBatchDispense);

        document.getElementById('ctrlFilterInput')?.addEventListener('input', renderCtrlDispenseTable);

        document.getElementById('ctrlRefreshBtn')?.addEventListener('click', () => {
            window.loadTodayCtrlList?.();
        });

        document.getElementById('ctrlDayTodayBtn')?.addEventListener('click', () => {
            selectedCtrlDayOffset = 0;
            document.getElementById('ctrlDayTodayBtn')?.classList.add('btn-danger', 'active');
            document.getElementById('ctrlDayTodayBtn')?.classList.remove('btn-outline-danger');
            document.getElementById('ctrlDayYesterdayBtn')?.classList.remove('btn-danger', 'active');
            document.getElementById('ctrlDayYesterdayBtn')?.classList.add('btn-outline-danger');
            renderCtrlDispenseTable();
        });

        document.getElementById('ctrlDayYesterdayBtn')?.addEventListener('click', () => {
            selectedCtrlDayOffset = 1;
            document.getElementById('ctrlDayYesterdayBtn')?.classList.add('btn-danger', 'active');
            document.getElementById('ctrlDayYesterdayBtn')?.classList.remove('btn-outline-danger');
            document.getElementById('ctrlDayTodayBtn')?.classList.remove('btn-danger', 'active');
            document.getElementById('ctrlDayTodayBtn')?.classList.add('btn-outline-danger');
            renderCtrlDispenseTable();
        });

        document.getElementById('ctrlModeBarcode')?.addEventListener('change', () => {
            if (getIpdSpecialMode() === 'PI_RETURN_MANUAL') {
                const modeManualRadio = document.getElementById('ctrlModeManual');
                if (modeManualRadio) modeManualRadio.checked = true;
                return;
            }
            document.getElementById('ctrlBarcodeSection')?.classList.remove('hidden');
            document.getElementById('ctrlManualSection')?.classList.add('hidden');
            setTimeout(() => { document.getElementById('ctrlBarcodeInput')?.focus(); }, 0);
        });

        document.getElementById('ctrlModeManual')?.addEventListener('change', () => {
            ensureCtrlDrugResetBtn();
            document.getElementById('ctrlBarcodeSection')?.classList.add('hidden');
            document.getElementById('ctrlManualSection')?.classList.remove('hidden');
            const pDateEl = document.getElementById('ctrlManualPrescribeDate');
            if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
            setTimeout(() => {
                drugInp?.focus();
                if (getIpdSpecialMode() === 'PI_RETURN_MANUAL') {
                    renderPiReturnMatches(drugInp?.value || '');
                }
            }, 0);
        });

        document.getElementById('ctrlResetOperatorBtn')?.addEventListener('click', () => {
            selectedCtrlOperator = null;
            opActiveIdx = -1;
            const inp = document.getElementById('ctrlOperatorSearchInput');
            const list = document.getElementById('ctrl-operator-autocomplete-list');
            const disp = document.getElementById('ctrlOperatorDisplay');
            if (inp) inp.value = '';
            if (list) list.innerHTML = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('ctrlOperatorSearchInput');
        const opList = document.getElementById('ctrl-operator-autocomplete-list');
        opInp?.addEventListener('input', () => {
            const q = opInp.value.trim().toUpperCase();
            opActiveIdx = -1;
            if (!opList) return;
            opList.innerHTML = '';
            if (!q) return;
            const matches = (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) || (u.name || '').toUpperCase().includes(q)
            ).slice(0, 12);

            matches.forEach((u, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`;
                div.addEventListener('click', () => {
                    selectedCtrlOperator = { empId: u.user_id, name: u.name };
                    opInp.value = `${u.name} (${u.user_id})`;
                    const disp = document.getElementById('ctrlOperatorDisplay');
                    if (disp) disp.textContent = `已選藥師：${u.name} (${u.user_id})`;
                    opList.innerHTML = '';
                    opActiveIdx = -1;
                    advanceFocusAfterPublicOperatorPicked();
                });
                div.addEventListener('mouseenter', () => {
                    opActiveIdx = idx;
                    highlightAutocomplete(opList, opActiveIdx);
                });
                opList.appendChild(div);
            });

            if (matches.length) {
                opActiveIdx = 0;
                highlightAutocomplete(opList, 0);
            }
        });

        opInp?.addEventListener('keydown', (e) => {
            if (!opList) return;
            const items = Array.from(opList.querySelectorAll('.autocomplete-item'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                opActiveIdx = opActiveIdx < 0 ? 0 : (opActiveIdx + 1) % items.length;
                highlightAutocomplete(opList, opActiveIdx);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                opActiveIdx = opActiveIdx <= 0 ? items.length - 1 : opActiveIdx - 1;
                highlightAutocomplete(opList, opActiveIdx);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                items[opActiveIdx >= 0 ? opActiveIdx : 0]?.click();
            }
        });

        drugInp?.addEventListener('focus', () => {
            if (getIpdSpecialMode() === 'PI_RETURN_MANUAL') {
                renderPiReturnMatches(drugInp.value);
            }
        });

        drugInp?.addEventListener('input', () => {
            const q = drugInp.value.trim().toUpperCase();
            drugActiveIdx = -1;
            if (!drugList) return;
            drugList.innerHTML = '';

            const isPiReturnOnly = getIpdSpecialMode() === 'PI_RETURN_MANUAL';
            if (isPiReturnOnly) {
                renderPiReturnMatches(q);
                return;
            }

            if (!q) return;
            const matches = getActiveCtrlDrugsOnly().filter(d =>
                (d.price_code || '').toUpperCase().includes(q) ||
                (d.inv_code || '').toUpperCase().includes(q) ||
                (d.drug_name || '').toUpperCase().includes(q)
            ).slice(0, 15);

            matches.forEach((d, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong>｜${API.escapeHtml(d.drug_name)}`;
                div.addEventListener('click', () => selectCtrlDrugItem(d, drugInp, drugList));
                div.addEventListener('mouseenter', () => {
                    drugActiveIdx = idx;
                    highlightAutocomplete(drugList, drugActiveIdx);
                });
                drugList.appendChild(div);
            });

            if (matches.length) {
                drugActiveIdx = 0;
                highlightAutocomplete(drugList, 0);
            }
        });

        drugInp?.addEventListener('keydown', (e) => {
            if (!drugList) return;
            const items = Array.from(drugList.querySelectorAll('.autocomplete-item'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                drugActiveIdx = drugActiveIdx < 0 ? 0 : (drugActiveIdx + 1) % items.length;
                highlightAutocomplete(drugList, drugActiveIdx);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                drugActiveIdx = drugActiveIdx <= 0 ? items.length - 1 : drugActiveIdx - 1;
                highlightAutocomplete(drugList, drugActiveIdx);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                items[drugActiveIdx >= 0 ? drugActiveIdx : 0]?.click();
            }
        });

        document.addEventListener('click', (e) => {
            if (opInp && opList && e.target !== opInp && !opList.contains(e.target)) {
                opList.innerHTML = '';
                opActiveIdx = -1;
            }
            if (drugInp && drugList && e.target !== drugInp && !drugList.contains(e.target)) {
                drugList.innerHTML = '';
                drugActiveIdx = -1;
            }
        });

        const barInp = document.getElementById('ctrlBarcodeInput');
        const barHost = document.getElementById('ctrlBarcodeSection');
        const drugScanLock = window.BarcodeFastQueue?.createLock({
            inputEl: barInp,
            hostEl: barHost,
            defaultText: '判讀卡控與紀錄中...'
        });

        if (barInp) {
            barInp.setAttribute('inputmode', 'latin');
            barInp.setAttribute('lang', 'en');
            barInp.style.imeMode = 'disabled';
        }

        barInp?.addEventListener('input', () => {
            if (barInp.readOnly) return;
            const cleaned = sanitizeBarcodeText(barInp.value);
            if (barInp.value !== cleaned) {
                barInp.value = cleaned;
            }
        });

        barInp?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isDispenseSubmitting || barInp.readOnly) return;

            const parsedBc = parseCtrlBarcodeSafe(e.target.value);
            const raw = parsedBc.clean;
            if (!raw) return;

            let clearAfterUnlock = false;
            let selectAfterUnlock = false;

            const runCore = async () => {
                if (parsedBc.isBurstDuplicate) {
                    await Swal.fire({
                        icon: 'info',
                        title: '偵測到同時間刷入兩次相同條碼',
                        html: `已自動拆出第一筆條碼進行判讀：<div class="font-monospace small mt-1">${API.escapeHtml(raw)}</div>`,
                        timer: 1300,
                        showConfirmButton: false
                    });
                }

                const found = findActiveCtrlDrugByCodeOrBarcode(raw);
                if (!found) {
                    const msg = isInAllMasterNonCtrl(raw)
                        ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥調劑僅限管制藥品項。`
                        : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                    selectAfterUnlock = true;
                    await Swal.fire('非管制藥或查無品項', msg, 'warning');
                    return;
                }

                const allowedByDup = await confirmDuplicateCtrlBarcodeOrBlock(raw, found);
                if (!allowedByDup) {
                    clearAfterUnlock = true;
                    return;
                }

                const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('ctrl-drug', raw, {
                    inv_code: found.inv_code,
                    drug_name: found.drug_name || ''
                });
                if (canProceed === false) {
                    clearAfterUnlock = true;
                    return;
                }

                const qtyNum = parseInt(parsedBc.qtyCandidate, 10);
                const qty = (!isNaN(qtyNum) && qtyNum > 0) ? qtyNum : 1;
                const prescribeDate = extractPrescribeDateFromBarcode(raw) || getTaipeiDateStr(0);

                const res = await submitCtrlDispense({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    prescribeDate,
                    patientNo: parsedBc.patientNo,
                    prescribeNo: parsedBc.orderNo
                });
                if (res?.succeeded) {
                    clearAfterUnlock = true;
                }
            };

            try {
                if (drugScanLock) {
                    await drugScanLock.run(runCore, { text: '判讀卡控與寫入中...' });
                } else {
                    await runCore();
                }
            } catch (err) {
                selectAfterUnlock = true;
                await Swal.fire('調劑失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (barInp) {
                    if (clearAfterUnlock) {
                        barInp.value = '';
                    }
                    if (!resetPublicCtrlOperatorAndFocus()) {
                        setTimeout(() => {
                            barInp.focus();
                            if (selectAfterUnlock && !clearAfterUnlock) {
                                barInp.select?.();
                            }
                        }, 0);
                    }
                }
            }
        });

        async function handleManualDispenseSubmit() {
            if (isDispenseSubmitting) return;
            const qtyInp = document.getElementById('ctrlManualQtyInput');
            const submitBtn = document.getElementById('ctrlManualQtySubmitBtn');
            const qty = parseInt(qtyInp?.value, 10);
            if (!selectedCtrlDrug || isNaN(qty) || qty <= 0) {
                await Swal.fire('數量無效', '請輸入大於 0 的調劑數量', 'warning');
                qtyInp?.focus();
                return;
            }
            if (submitBtn) submitBtn.disabled = true;
            try {
                const res = await submitCtrlDispense({
                    drug: selectedCtrlDrug,
                    qty,
                    inputMode: '手動',
                    prescribeDate: document.getElementById('ctrlManualPrescribeDate')?.value || getTaipeiDateStr(0),
                    patientNo: (document.getElementById('ctrlManualPatientNo')?.value || '').trim(),
                    prescribeNo: (document.getElementById('ctrlManualPrescribeNo')?.value || '').trim()
                });
                resetManualDispenseFields();
                if (!res?.isPublicReset) {
                    drugInp?.focus();
                }
            } catch (err) {
                await Swal.fire('調劑失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        }

        document.getElementById('ctrlManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            await handleManualDispenseSubmit();
        });
        document.getElementById('ctrlManualQtySubmitBtn')?.addEventListener('click', handleManualDispenseSubmit);
    });
})();
