// js/ctrl_return.js
(function () {
    const ONLINE_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

    let ctrlRetRowsCache = [];
    let selectedRetDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedRetOperator = null;
    let selectedRetDrug = null;
    let parsedRetBarcodeData = null;
    let isReturnSubmitting = false;
    let isReturnVoiding = false;
    let opActiveIdx = -1;
    let drugActiveIdx = -1;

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

    function parseRetBarcodeSafe(rawBarcode) {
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
        const { clean, parts } = parseRetBarcodeSafe(rawBarcode);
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

    function getActiveCtrlDrugsOnly() {
        return (window.ctrlDrugDB || []).filter(d => d && (d.status === '可用' || d.status === '啟用'));
    }

    function findActiveCtrlDrugByCodeOrBarcode(rawBarcode) {
        const { clean, parts, codeCandidate } = parseRetBarcodeSafe(rawBarcode);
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
        const { clean, parts, codeCandidate } = parseRetBarcodeSafe(rawBarcode);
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
        const val = r.return_no || r.prescribe_no || '';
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

    function syncDefaultRetOperator() {
        const empId = (window.currentUser?.empId || '').trim();
        const name = (window.currentUser?.name || '').trim();
        const inp = document.getElementById('ctrlRetOperatorSearchInput');
        const disp = document.getElementById('ctrlRetOperatorDisplay');

        if (window.workMode === 'public') {
            selectedRetOperator = null;
            if (inp) inp.value = '';
            if (disp) disp.textContent = '公用機台模式：請輸入員編或姓名';
        } else {
            selectedRetOperator = empId ? { empId, name } : null;
            if (inp) inp.value = empId ? `${name} (${empId})` : '';
            if (disp) disp.textContent = empId ? `目前操作藥師：${name} (${empId})` : '';
        }
    }

    window.applyCtrlRetWorkModeChange = syncDefaultRetOperator;

    function resetPublicRetOperatorAndFocus() {
        if (window.workMode !== 'public') return false;
        selectedRetOperator = null;
        opActiveIdx = -1;
        const inp = document.getElementById('ctrlRetOperatorSearchInput');
        const list = document.getElementById('ctrl-ret-operator-autocomplete-list');
        const disp = document.getElementById('ctrlRetOperatorDisplay');
        if (inp) inp.value = '';
        if (list) list.innerHTML = '';
        if (disp) disp.textContent = '公用機台模式：請輸入員編或姓名';
        setTimeout(() => {
            inp?.focus();
            inp?.select?.();
        }, 40);
        return true;
    }

    let defaultCtrlRetActionType = '';

    function ensureCtrlRetWorkItemAlertEl() {
        const sel = document.getElementById('ctrlRetActionType');
        if (!sel) return null;
        let alertEl = document.getElementById('ctrlRetWorkItemMismatchAlert');
        if (!alertEl) {
            alertEl = document.createElement('div');
            alertEl.id = 'ctrlRetWorkItemMismatchAlert';
            alertEl.className = 'small fw-bold mt-1 hidden';
            alertEl.style.color = '#c2410c';
            sel.parentElement?.appendChild(alertEl);
        }
        return alertEl;
    }

    function checkCtrlRetWorkItemAlert() {
        const sel = document.getElementById('ctrlRetActionType');
        const alertEl = ensureCtrlRetWorkItemAlertEl();
        if (!sel || !alertEl) return;

        const cur = (sel.value || '').trim();
        if (defaultCtrlRetActionType && cur && cur !== defaultCtrlRetActionType) {
            alertEl.textContent = `⚠️ 目前選擇「${cur}」，與預設工作項目「${defaultCtrlRetActionType}」不符`;
            alertEl.classList.remove('hidden');
        } else {
            alertEl.textContent = '';
            alertEl.classList.add('hidden');
        }
    }

    async function populateCtrlRetWorkItems(forceResetToDefault = true) {
        const station = getCurrentStation();
        const sel = document.getElementById('ctrlRetActionType');
        if (!sel) return;
        const prevVal = sel.value;
        try {
            const items = await API.get('getCtrlWorkItems', { station, tabType: '退藥' });
            const list = Array.isArray(items) && items.length ? items : [{ item_name: '線上退藥' }];
            sel.innerHTML = list.map(it =>
                `<option value="${API.escapeHtml(it.item_name)}">${API.escapeHtml(it.item_name)}</option>`
            ).join('');
            defaultCtrlRetActionType = list[0]?.item_name || '線上退藥';
        } catch (_) {
            sel.innerHTML = '<option value="線上退藥">線上退藥</option>';
            defaultCtrlRetActionType = '線上退藥';
        }

        if (!forceResetToDefault && prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
            sel.value = prevVal;
        } else {
            sel.value = defaultCtrlRetActionType;
        }
        checkCtrlRetWorkItemAlert();
    }

    function renderCtrlReturnRow(r) {
        const isVoid = r.record_status === '已作廢';
        const tpDt = toTaipeiTimeStr(r.created_at);
        const timePart = tpDt.split(' ')[1] || tpDt;
        const qtyInfo = resolveDisplayQuantityInfo(r, { isReturnTab: true });
        const qtyCls = qtyInfo.isNegative ? 'text-danger' : 'text-success';
        const balHtml = resolveBothSidesBalanceHtml(r);

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const actHtml = renderActionCellWithSapGuard(r, 'voidCtrlReturnRecord');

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

    function renderCtrlReturnTable() {
        const tbody = document.getElementById('ctrlRetRecentList');
        const badge = document.getElementById('ctrlRetDayDateBadge');
        const countBadge = document.getElementById('ctrlRetQueueCount');
        if (!tbody) return;

        const todayStr = getTaipeiDateStr(0);
        const targetDate = getTaipeiDateStr(selectedRetDayOffset);
        if (badge) badge.textContent = targetDate;

        const kw = (document.getElementById('ctrlRetFilterInput')?.value || '').trim().toUpperCase();

        const rows = (ctrlRetRowsCache || []).filter(r => {
            const dStr = toTaipeiTimeStr(r.created_at).substring(0, 10);
            if (dStr !== targetDate) return false;
            if (!kw) return true;
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.action_type || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''} ${r.record_status || ''} ${r.return_no || ''} ${r.prescribe_no || ''} ${r.patient_no || ''}`.toUpperCase();
            return hay.includes(kw);
        });

        if (countBadge) countBadge.textContent = `${rows.length} 筆`;

        tbody.innerHTML = rows.map(r => renderCtrlReturnRow(r)).join('')
            || `<tr><td colspan="10" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無管藥退藥或相關調撥紀錄</td></tr>`;
    }

    window.ctrlRetRecentList = [];

    window.loadTodayCtrlRetList = async function () {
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
            ctrlRetRowsCache = (Array.isArray(rows) ? rows : []).filter(r => {
                if (!isCtrlRecord(r)) return false;
                const isReturn = (!station || (r.station || '').trim() === station)
                    && !isTransferRecord(r)
                    && (String(r.action_type || '').includes('退藥') || Number(r.quantity || 0) > 0);
                return isReturn || isRelatedCtrlTransfer(r, station);
            });
            window.ctrlRetRecentList = ctrlRetRowsCache;
            renderCtrlReturnTable();
        } catch (err) {
            console.warn('載入管藥退藥紀錄失敗:', err);
        }
    };

    window.voidCtrlReturnRecord = async function (id) {
        if (isReturnVoiding) return;
        const target = ctrlRetRowsCache.find(r => String(r.id) === String(id));
        if (target && isLockedByAuditOrSap(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已有覆核或 SAP 處理進度，不可作廢', 'warning');
            return;
        }

        isReturnVoiding = true;
        try {
            if (typeof window.voidTransactionWithAuth === 'function') {
                await window.voidTransactionWithAuth(id, async () => {
                    window.markBarcodeRecordVoided?.(id);
                    if (target?.raw_barcode) window.markBarcodeRecordVoided?.(target.raw_barcode);
                    await window.loadTodayCtrlRetList();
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
            await window.loadTodayCtrlRetList();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        } finally {
            isReturnVoiding = false;
        }
    };

    async function submitCtrlReturn({ drug, qty, inputMode, rawBarcode = '', prescribeDate = '', patientNo = '', prescribeNo = '', returnNo = '' }) {
        if (isReturnSubmitting) return false;
        const unlocked = await window.ensureCtrlOperationUnlocked?.('1-3級管藥退藥');
        if (unlocked === false) return false;

        const station = getCurrentStation();
        const actionType = document.getElementById('ctrlRetActionType')?.value || '線上退藥';
        const remark = (document.getElementById('ctrlRetRemarkInput')?.value || '').trim();
        const absQty = Math.abs(parseInt(qty, 10));

        if (!selectedRetOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('ctrlRetOperatorSearchInput')?.focus();
            return false;
        }
        if (!drug?.inv_code || isNaN(absQty) || absQty <= 0) {
            await Swal.fire('資料不完整', '請選擇管制藥並輸入大於 0 的退藥數量', 'warning');
            return false;
        }

        const qtyInp = document.getElementById('ctrlRetManualQtyInput');
        const barQtyInp = document.getElementById('ctrlRetBarcodeQty');
        isReturnSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;
        if (barQtyInp) barQtyInp.disabled = true;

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
                quantity: absQty,
                input_mode: inputMode,
                raw_barcode: rawBarcode,
                prescribe_date: prescribeDate || getTaipeiDateStr(0),
                patient_no: patientNo || '',
                prescribe_no: prescribeNo || '',
                return_no: returnNo || '',
                operator_id: selectedRetOperator.empId,
                operator_name: selectedRetOperator.name,
                remark
            });

            if (inputMode === '條碼' && rawBarcode) {
                window.recordDuplicateBarcodeSuccess?.('ctrl-return', {
                    id: createdRes?.id ?? '',
                    raw_barcode: rawBarcode,
                    inv_code: drug.inv_code,
                    drug_name: drug.drug_name || ''
                });
            }

            checkCtrlRetWorkItemAlert();
            await window.loadTodayCtrlRetList();
            succeeded = true;
        } finally {
            isReturnSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
            if (barQtyInp) barQtyInp.disabled = false;
        }

        if (succeeded) {
            const isPublicReset = resetPublicRetOperatorAndFocus();
            if (!isPublicReset && inputMode === '條碼') {
                const barInp = document.getElementById('ctrlRetBarcodeInput');
                if (barInp) {
                    barInp.value = '';
                    setTimeout(() => { barInp.focus(); }, 0);
                }
            }
            return { succeeded: true, isPublicReset };
        }
        return false;
    }

    function resetRetBarcodeConfirm() {
        parsedRetBarcodeData = null;
        document.getElementById('ctrlRetBarcodeConfirmSection')?.classList.add('hidden');
        const qtyEl = document.getElementById('ctrlRetBarcodeQty');
        const retNoEl = document.getElementById('ctrlRetBarcodeReturnNo');
        if (qtyEl) qtyEl.value = '';
        if (retNoEl) retNoEl.value = '';
    }

    function resetManualReturnFields() {
        selectedRetDrug = null;
        drugActiveIdx = -1;
        const drugInp = document.getElementById('ctrlRetDrugSearchInput');
        const drugList = document.getElementById('ctrl-ret-autocomplete-list');
        const qtyInp = document.getElementById('ctrlRetManualQtyInput');
        const dateInp = document.getElementById('ctrlRetManualPrescribeDate');
        if (drugInp) drugInp.value = '';
        if (drugList) drugList.innerHTML = '';
        if (qtyInp) qtyInp.value = '';
        if (dateInp) dateInp.value = getTaipeiDateStr(0);
        ['ctrlRetManualPatientNo', 'ctrlRetManualPrescribeNo', 'ctrlRetManualReturnNo'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        document.getElementById('ctrlRetManualQtySection')?.classList.add('hidden');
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

    function selectCtrlRetDrugItem(d, drugInp, drugList) {
        selectedRetDrug = d;
        drugActiveIdx = -1;
        if (drugInp) drugInp.value = `${d.inv_code} - ${d.drug_name}`;
        if (drugList) drugList.innerHTML = '';
        const sel = document.getElementById('ctrlRetManualSelectedDrug');
        if (sel) sel.textContent = `${d.inv_code} - ${d.drug_name}`;
        const pDateEl = document.getElementById('ctrlRetManualPrescribeDate');
        if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
        document.getElementById('ctrlRetManualQtySection')?.classList.remove('hidden');
        document.getElementById('ctrlRetManualPatientNo')?.focus();
    }

    window.initCtrlReturnSection = function () {
        const station = getCurrentStation();
        const stBadge = document.getElementById('ctrlRetStationDisplay');
        if (stBadge && station) stBadge.textContent = station;
        resetRetBarcodeConfirm();
        syncDefaultRetOperator();
        populateCtrlRetWorkItems(true);
        window.loadTodayCtrlRetList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlRetActionType')?.addEventListener('change', checkCtrlRetWorkItemAlert);
        document.getElementById('ctrlRetFilterInput')?.addEventListener('input', renderCtrlReturnTable);

        document.getElementById('ctrlRetRefreshBtn')?.addEventListener('click', () => {
            window.loadTodayCtrlRetList?.();
        });

        document.getElementById('ctrlRetDayTodayBtn')?.addEventListener('click', () => {
            selectedRetDayOffset = 0;
            document.getElementById('ctrlRetDayTodayBtn')?.classList.add('active');
            document.getElementById('ctrlRetDayYesterdayBtn')?.classList.remove('active');
            renderCtrlReturnTable();
        });

        document.getElementById('ctrlRetDayYesterdayBtn')?.addEventListener('click', () => {
            selectedRetDayOffset = 1;
            document.getElementById('ctrlRetDayYesterdayBtn')?.classList.add('active');
            document.getElementById('ctrlRetDayTodayBtn')?.classList.remove('active');
            renderCtrlReturnTable();
        });

        document.getElementById('ctrlRetModeBarcode')?.addEventListener('change', () => {
            document.getElementById('ctrlRetBarcodeSection')?.classList.remove('hidden');
            document.getElementById('ctrlRetManualSection')?.classList.add('hidden');
            setTimeout(() => { document.getElementById('ctrlRetBarcodeInput')?.focus(); }, 0);
        });

        document.getElementById('ctrlRetModeManual')?.addEventListener('change', () => {
            document.getElementById('ctrlRetBarcodeSection')?.classList.add('hidden');
            document.getElementById('ctrlRetManualSection')?.classList.remove('hidden');
            resetRetBarcodeConfirm();
            const pDateEl = document.getElementById('ctrlRetManualPrescribeDate');
            if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
            setTimeout(() => { document.getElementById('ctrlRetDrugSearchInput')?.focus(); }, 0);
        });

        document.getElementById('ctrlRetCancelBarcodeBtn')?.addEventListener('click', () => {
            resetRetBarcodeConfirm();
            const barInp = document.getElementById('ctrlRetBarcodeInput');
            if (barInp) barInp.value = '';
            setTimeout(() => { barInp?.focus(); }, 0);
        });

        document.getElementById('ctrlRetResetOperatorBtn')?.addEventListener('click', () => {
            selectedRetOperator = null;
            opActiveIdx = -1;
            const inp = document.getElementById('ctrlRetOperatorSearchInput');
            const list = document.getElementById('ctrl-ret-operator-autocomplete-list');
            const disp = document.getElementById('ctrlRetOperatorDisplay');
            if (inp) inp.value = '';
            if (list) list.innerHTML = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('ctrlRetOperatorSearchInput');
        const opList = document.getElementById('ctrl-ret-operator-autocomplete-list');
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
                    selectedRetOperator = { empId: u.user_id, name: u.name };
                    opInp.value = `${u.name} (${u.user_id})`;
                    const disp = document.getElementById('ctrlRetOperatorDisplay');
                    if (disp) disp.textContent = `已選藥師：${u.name} (${u.user_id})`;
                    opList.innerHTML = '';
                    opActiveIdx = -1;
                    setTimeout(() => {
                        if (document.getElementById('ctrlRetModeManual')?.checked) {
                            document.getElementById('ctrlRetDrugSearchInput')?.focus();
                        } else {
                            document.getElementById('ctrlRetBarcodeInput')?.focus();
                        }
                    }, 0);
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

        const barInp = document.getElementById('ctrlRetBarcodeInput');
        const barHost = document.getElementById('ctrlRetBarcodeSection');
        const retScanLock = window.BarcodeFastQueue?.createLock({
            inputEl: barInp,
            hostEl: barHost,
            defaultText: '判讀條碼卡控中...'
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
            if (isReturnSubmitting || barInp.readOnly) return;

            const parsedBc = parseRetBarcodeSafe(e.target.value);
            const raw = parsedBc.clean;
            if (!raw) return;

            let clearAfterUnlock = false;
            let selectAfterUnlock = false;
            let focusQtyAfterUnlock = false;

            const runParse = async () => {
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
                        ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥退藥僅限管制藥品項。`
                        : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                    selectAfterUnlock = true;
                    await Swal.fire('非管制藥或查無品項', msg, 'warning');
                    return;
                }

                const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('ctrl-return', raw, {
                    inv_code: found.inv_code,
                    drug_name: found.drug_name || ''
                });
                if (canProceed === false) {
                    clearAfterUnlock = true;
                    return;
                }

                const qtyNum = parseInt(parsedBc.qtyCandidate, 10);
                const defaultQty = (!isNaN(qtyNum) && qtyNum > 0) ? qtyNum : 1;
                const parsedPrescribeDate = extractPrescribeDateFromBarcode(raw) || getTaipeiDateStr(0);

                parsedRetBarcodeData = {
                    drug: found,
                    rawBarcode: raw,
                    patientNo: parsedBc.patientNo,
                    prescribeNo: parsedBc.orderNo,
                    prescribeDate: parsedPrescribeDate
                };

                const drugLbl = document.getElementById('ctrlRetParsedDrug');
                const patLbl = document.getElementById('ctrlRetParsedPatient');
                const preLbl = document.getElementById('ctrlRetParsedPrescribe');
                const dateLbl = document.getElementById('ctrlRetParsedDate');
                const qtyInp = document.getElementById('ctrlRetBarcodeQty');

                if (drugLbl) drugLbl.textContent = `${found.inv_code} - ${found.drug_name}`;
                if (patLbl) patLbl.textContent = parsedBc.patientNo || '-';
                if (preLbl) preLbl.textContent = parsedBc.orderNo || '-';
                if (dateLbl) dateLbl.textContent = parsedRetBarcodeData.prescribeDate;
                if (qtyInp) qtyInp.value = String(defaultQty);

                document.getElementById('ctrlRetBarcodeConfirmSection')?.classList.remove('hidden');
                focusQtyAfterUnlock = true;
            };

            if (retScanLock) {
                await retScanLock.run(runParse, { text: '判讀條碼卡控中...' });
            } else {
                await runParse();
            }

            if (clearAfterUnlock && barInp) {
                barInp.value = '';
            }
            if (focusQtyAfterUnlock) {
                const qtyInp = document.getElementById('ctrlRetBarcodeQty');
                setTimeout(() => {
                    qtyInp?.focus();
                    qtyInp?.select?.();
                }, 0);
            } else if (barInp) {
                setTimeout(() => {
                    barInp.focus();
                    if (selectAfterUnlock) barInp.select?.();
                }, 0);
            }
        });

        async function handleBarcodeReturnQtySubmit() {
            if (isReturnSubmitting) return;
            if (!parsedRetBarcodeData?.drug) return;
            const qtyInp = document.getElementById('ctrlRetBarcodeQty');
            const submitBtn = document.getElementById('ctrlRetBarcodeSubmitBtn');
            const qty = parseInt(qtyInp?.value, 10);
            if (isNaN(qty) || qty <= 0) {
                await Swal.fire('數量無效', '請輸入大於 0 的退藥數量', 'warning');
                qtyInp?.focus();
                return;
            }

            if (submitBtn) submitBtn.disabled = true;
            retScanLock?.lock('退藥紀錄寫入中...');
            try {
                const res = await submitCtrlReturn({
                    drug: parsedRetBarcodeData.drug,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: parsedRetBarcodeData.rawBarcode,
                    prescribeDate: parsedRetBarcodeData.prescribeDate,
                    patientNo: parsedRetBarcodeData.patientNo,
                    prescribeNo: parsedRetBarcodeData.prescribeNo,
                    returnNo: (document.getElementById('ctrlRetBarcodeReturnNo')?.value || '').trim()
                });
                resetRetBarcodeConfirm();
                retScanLock?.unlock({ clearInput: Boolean(res?.succeeded), focusInput: false });
                if (!res?.isPublicReset && barInp) {
                    setTimeout(() => { barInp.focus(); }, 0);
                }
            } catch (err) {
                retScanLock?.unlock({ clearInput: false, focusInput: false });
                setTimeout(() => { qtyInp?.focus(); qtyInp?.select?.(); }, 0);
                await Swal.fire('退藥失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        }

        document.getElementById('ctrlRetBarcodeQty')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            await handleBarcodeReturnQtySubmit();
        });
        document.getElementById('ctrlRetBarcodeSubmitBtn')?.addEventListener('click', handleBarcodeReturnQtySubmit);

        const drugInp = document.getElementById('ctrlRetDrugSearchInput');
        const drugList = document.getElementById('ctrl-ret-autocomplete-list');
        drugInp?.addEventListener('input', () => {
            const q = drugInp.value.trim().toUpperCase();
            drugActiveIdx = -1;
            if (!drugList) return;
            drugList.innerHTML = '';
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
                div.addEventListener('click', () => selectCtrlRetDrugItem(d, drugInp, drugList));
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

        async function handleManualReturnSubmit() {
            if (isReturnSubmitting) return;
            const qtyInp = document.getElementById('ctrlRetManualQtyInput');
            const submitBtn = document.getElementById('ctrlRetManualQtySubmitBtn');
            const qty = parseInt(qtyInp?.value, 10);
            if (!selectedRetDrug || isNaN(qty) || qty <= 0) {
                await Swal.fire('數量無效', '請輸入大於 0 的退藥數量', 'warning');
                qtyInp?.focus();
                return;
            }
            if (submitBtn) submitBtn.disabled = true;
            try {
                const res = await submitCtrlReturn({
                    drug: selectedRetDrug,
                    qty,
                    inputMode: '手動',
                    prescribeDate: document.getElementById('ctrlRetManualPrescribeDate')?.value || getTaipeiDateStr(0),
                    patientNo: (document.getElementById('ctrlRetManualPatientNo')?.value || '').trim(),
                    prescribeNo: (document.getElementById('ctrlRetManualPrescribeNo')?.value || '').trim(),
                    returnNo: (document.getElementById('ctrlRetManualReturnNo')?.value || '').trim()
                });
                resetManualReturnFields();
                if (!res?.isPublicReset) {
                    drugInp?.focus();
                }
            } catch (err) {
                await Swal.fire('退藥失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        }

        document.getElementById('ctrlRetManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            await handleManualReturnSubmit();
        });
        document.getElementById('ctrlRetManualQtySubmitBtn')?.addEventListener('click', handleManualReturnSubmit);
    });
})();
