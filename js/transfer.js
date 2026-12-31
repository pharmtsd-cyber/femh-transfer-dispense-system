// js/transfer.js
(function () {
    const ONLINE_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

    let allTwoDaysTransfers = [];
    let selectedTransDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedTransferDrug = null;
    let selectedTransferOperator = null;
    let parsedTransferBarcodeData = null;
    let allowCtrlBarcode = false;
    let isTransferSubmitting = false;
    let isTransferVoiding = false;
    let opActiveIdx = -1;
    let drugActiveIdx = -1;
    let transferWorkType = 'general'; // 'general' | 'pi_return'
    let deptOptionsSnapshotHtml = '';

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTaipeiDateStr(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
    }

    function toTaipeiDateTimeStr(raw) {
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

    function parseBarcodeSegments(rawBarcode) {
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
        const { clean, parts } = parseBarcodeSegments(rawBarcode);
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

    function isPiCtrlAmpDrug(d) {
        if (!d) return false;
        const inv = String(d.inv_code || '').trim().toUpperCase();
        if (!inv.startsWith('PI')) return false;
        return isCtrlDrugItem(inv, d.price_code);
    }

    function getSearchableDrugPool() {
        if (transferWorkType === 'pi_return') {
            const ctrlPool = [
                ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
                ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
            ];
            const masterByInv = new Map(
                (Array.isArray(window.realDrugDB) ? window.realDrugDB : []).map(d => [
                    String(d?.inv_code || '').trim().toUpperCase(),
                    d
                ])
            );
            const seen = new Set();
            const list = [];
            ctrlPool.forEach(d => {
                const inv = String(d?.inv_code || '').trim().toUpperCase();
                if (!inv || !inv.startsWith('PI') || seen.has(inv)) return;
                seen.add(inv);
                const master = masterByInv.get(inv) || {};
                list.push({
                    ...master,
                    ...d,
                    inv_code: d.inv_code || master.inv_code,
                    price_code: d.price_code || master.price_code || '',
                    drug_name: d.drug_name || master.drug_name || ''
                });
            });
            return list;
        }
        return Array.isArray(window.realDrugDB) ? window.realDrugDB : [];
    }

    function findDrugFromAllMaster(rawBarcode) {
        const { clean, parts, codeCandidate } = parseBarcodeSegments(rawBarcode);
        const candidates = Array.from(new Set([
            codeCandidate,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const masterList = getSearchableDrugPool();

        for (const cand of candidates) {
            const exact = masterList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === cand ||
                String(d.price_code || '').trim().toUpperCase() === cand
            );
            if (exact) return exact;

            const convertedInv = ('P' + cand.replace(/\*/g, '8').replace(/\+/g, '9')).toUpperCase();
            const byConverted = masterList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === convertedInv
            );
            if (byConverted) return byConverted;
        }

        return null;
    }

    function isCtrlDrugItem(invCode, priceCode) {
        const inv = String(invCode || '').trim().toUpperCase();
        const pc = String(priceCode || '').trim().toUpperCase();
        const ctrlLists = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        return ctrlLists.some(d =>
            (String(d.inv_code || '').trim().toUpperCase() === inv) ||
            (pc && String(d.price_code || '').trim().toUpperCase() === pc)
        );
    }

    function syncAllowCtrlBarcodeUI(enabled) {
        allowCtrlBarcode = Boolean(enabled);
        const sw = document.getElementById('allowCtrlBarcodeSwitch');
        const lbl = document.getElementById('allowCtrlBarcodeLabel');
        if (sw) sw.checked = allowCtrlBarcode;
        if (lbl) {
            lbl.textContent = allowCtrlBarcode
                ? '✅ 管制藥條碼：已開放刷入（完成 1 筆或切頁後自動關閉）'
                : '🚫 管制藥條碼：預設不可刷入';
            lbl.classList.toggle('text-danger', allowCtrlBarcode);
        }
    }

    function resetTransferBarcodeConfirm() {
        parsedTransferBarcodeData = null;
        document.getElementById('transferBarcodeConfirmSection')?.classList.add('hidden');
        const qtyEl = document.getElementById('transferBarcodeQty');
        if (qtyEl) qtyEl.value = '';
    }

    function captureFullDeptSnapshotIfValid(selectEl) {
        if (!selectEl || !selectEl.innerHTML) return;
        const optVals = Array.from(selectEl.options).map(o => String(o.value || '').trim()).filter(Boolean);
        const onlyPiDepts = optVals.length > 0 && optVals.every(v => v === '住院藥局' || v === '急診藥局');
        if (!onlyPiDepts && (optVals.length > 2 || selectEl.innerHTML.includes('藥品管理組'))) {
            deptOptionsSnapshotHtml = selectEl.innerHTML;
        }
    }

    function buildFullDeptOptionsHtml(currentOut, currentIn) {
        if (deptOptionsSnapshotHtml && deptOptionsSnapshotHtml.includes('<option')) {
            return deptOptionsSnapshotHtml;
        }

        const rawUnits = Array.isArray(window.transferUnitsDB)
            ? window.transferUnitsDB
            : (Array.isArray(window.allTransferUnits) ? window.allTransferUnits : []);

        const activeUnits = rawUnits.filter(u =>
            u && u.status !== '停用' && u.status !== '關檔' && u.is_active !== 0 && u.is_active !== false
        );

        if (activeUnits.length) {
            const grouped = new Map();
            activeUnits.forEach(u => {
                if (typeof u === 'string') {
                    const name = u.trim();
                    if (!name) return;
                    if (!grouped.has('單位')) grouped.set('單位', []);
                    if (!grouped.get('單位').includes(name)) grouped.get('單位').push(name);
                    return;
                }
                const name = String(u.unit_name || u.dept_name || u.name || u.value || '').trim();
                if (!name) return;
                const cat = String(u.unit_category || u.category || u.dept_category || '單位').trim();
                if (!grouped.has(cat)) grouped.set(cat, []);
                if (!grouped.get(cat).includes(name)) grouped.get(cat).push(name);
            });

            if (grouped.size > 0) {
                let html = '';
                grouped.forEach((names, cat) => {
                    html += `<optgroup label="${API.escapeHtml(cat)}">`;
                    html += names.map(n => `<option value="${API.escapeHtml(n)}">${API.escapeHtml(n)}</option>`).join('');
                    html += `</optgroup>`;
                });
                return html;
            }
        }

        const fallback = Array.from(new Set([
            '藥品管理組',
            '門診藥局',
            '住院藥局',
            '急診藥局',
            '調配藥局',
            currentOut,
            currentIn
        ].map(v => String(v || '').trim()).filter(Boolean)));

        return fallback.map(n => `<option value="${API.escapeHtml(n)}">${API.escapeHtml(n)}</option>`).join('');
    }

    function syncDeptSelectForWorkType() {
        const outEl = document.getElementById('outDept');
        const inEl = document.getElementById('inDept');
        if (!outEl || !inEl) return;

        if (transferWorkType !== 'pi_return') {
            captureFullDeptSnapshotIfValid(outEl);
        }

        if (transferWorkType === 'pi_return') {
            const allowedHtml = `
                <option value="住院藥局">住院藥局</option>
                <option value="急診藥局">急診藥局</option>
            `;
            outEl.innerHTML = allowedHtml;
            inEl.innerHTML = allowedHtml;
            outEl.value = '住院藥局';
            inEl.value = '急診藥局';
        } else {
            const prevOut = outEl.value;
            const prevIn = inEl.value;
            const fullHtml = buildFullDeptOptionsHtml(prevOut, prevIn);
            if (fullHtml) {
                outEl.innerHTML = fullHtml;
                inEl.innerHTML = fullHtml;
                captureFullDeptSnapshotIfValid(outEl);
            }
            if (prevOut && Array.from(outEl.options).some(o => o.value === prevOut)) {
                outEl.value = prevOut;
            }
            if (prevIn && Array.from(inEl.options).some(o => o.value === prevIn)) {
                inEl.value = prevIn;
            }
        }

        checkTransferDeptAlert();
    }

    function applyTransferWorkCategoryUI() {
        const isPi = transferWorkType === 'pi_return';
        const generalRadio = document.getElementById('transferModeGeneral');
        const piRadio = document.getElementById('transferModePiReturn');
        const piHint = document.getElementById('piReturnHintText');
        const modeBarcodeRadio = document.getElementById('modeBarcode');
        const modeManualRadio = document.getElementById('modeManual');
        const modeGroup = modeBarcodeRadio?.closest('.btn-group');
        const barcodeSec = document.getElementById('barcodeSection');
        const manualSec = document.getElementById('manualSection');
        const ctrlSwitchBox = document.getElementById('allowCtrlBarcodeSwitch')?.closest('.border');
        const drugInp = document.getElementById('drugSearchInput');

        if (generalRadio) generalRadio.checked = !isPi;
        if (piRadio) piRadio.checked = isPi;
        if (piHint) piHint.classList.toggle('hidden', !isPi);

        if (isPi) {
            if (modeManualRadio) modeManualRadio.checked = true;
            if (modeBarcodeRadio) modeBarcodeRadio.checked = false;
            modeGroup?.classList.add('hidden');
            ctrlSwitchBox?.classList.add('hidden');
            barcodeSec?.classList.add('hidden');
            manualSec?.classList.remove('hidden');
            if (drugInp) {
                drugInp.placeholder = '僅限 PI 管制藥針劑（輸入 PI 代碼或藥名搜尋，按 Enter 選取）...';
            }
        } else {
            modeGroup?.classList.remove('hidden');
            ctrlSwitchBox?.classList.remove('hidden');
            if (drugInp) {
                drugInp.placeholder = '輸入批價代碼、藥品代碼或藥名...';
            }
            if (modeManualRadio?.checked) {
                barcodeSec?.classList.add('hidden');
                manualSec?.classList.remove('hidden');
            } else {
                if (modeBarcodeRadio) modeBarcodeRadio.checked = true;
                barcodeSec?.classList.remove('hidden');
                manualSec?.classList.add('hidden');
            }
        }

        resetTransferBarcodeConfirm();
        resetManualTransferFields();
        syncDeptSelectForWorkType();
    }

    window.resetTransferCtrlBarcodeLock = function () {
        syncAllowCtrlBarcodeUI(false);
        resetTransferBarcodeConfirm();
        if (transferWorkType !== 'general') {
            transferWorkType = 'general';
            applyTransferWorkCategoryUI();
            window.applyTransferDefaultDepts();
        }
    };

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

    function isTransferRelatedToLoginStation(r, station) {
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
            const voidDt = toTaipeiDateTimeStr(r.updated_at || '');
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

    const DEFAULT_OUT_DEPT = '藥品管理組';

    function getDefaultInDept(station) {
        return (station || getCurrentStation() || '').trim();
    }

    window.applyTransferDefaultDepts = function () {
        const station = getCurrentStation();
        const outEl = document.getElementById('outDept');
        const inEl = document.getElementById('inDept');
        const badge = document.getElementById('transferStationBadge');
        if (badge && station) badge.textContent = transferWorkType === 'pi_return' ? '管針調還' : station;

        if (transferWorkType !== 'pi_return') {
            captureFullDeptSnapshotIfValid(outEl);
        }

        if (transferWorkType === 'pi_return') {
            syncDeptSelectForWorkType();
            return;
        }

        if (outEl && inEl) {
            const fullHtml = buildFullDeptOptionsHtml(outEl.value, inEl.value);
            if (fullHtml && outEl.options.length <= 2) {
                outEl.innerHTML = fullHtml;
                inEl.innerHTML = fullHtml;
            }
        }

        if (outEl) {
            const hasStore = Array.from(outEl.options).some(o => o.value === DEFAULT_OUT_DEPT);
            if (hasStore) {
                outEl.value = DEFAULT_OUT_DEPT;
            } else if (outEl.options.length > 0) {
                const fallbackOut = Array.from(outEl.options).find(o => o.value !== station);
                outEl.value = fallbackOut ? fallbackOut.value : outEl.options[0].value;
            }
        }

        const expectedIn = getDefaultInDept(station);
        if (inEl && expectedIn && Array.from(inEl.options).some(o => o.value === expectedIn)) {
            inEl.value = expectedIn;
        }

        checkTransferDeptAlert();
    };

    function checkTransferDeptAlert() {
        const outVal = document.getElementById('outDept')?.value || '';
        const inVal = document.getElementById('inDept')?.value || '';
        const alertBox = document.getElementById('transferDeptAlertBox');
        if (!alertBox) return;

        const station = getCurrentStation();
        const expectedOut = transferWorkType === 'pi_return'
            ? ''
            : (Array.from(document.getElementById('outDept')?.options || []).some(o => o.value === DEFAULT_OUT_DEPT)
                ? DEFAULT_OUT_DEPT
                : (outVal || ''));
        const expectedIn = transferWorkType === 'pi_return' ? '' : getDefaultInDept(station);

        const warnings = [];
        if (outVal && inVal && outVal === inVal) {
            warnings.push('撥出單位與撥入單位不可相同');
        }
        if (expectedOut && outVal && outVal !== expectedOut) {
            warnings.push(`撥出單位與預設值「${expectedOut}」不符（目前：${outVal}）`);
        }
        if (expectedIn && inVal && inVal !== expectedIn) {
            warnings.push(`撥入單位與預設值「${expectedIn}」不符（目前：${inVal}）`);
        }

        if (warnings.length) {
            alertBox.textContent = '⚠️ ' + warnings.join('；');
            alertBox.classList.remove('hidden');
        } else {
            alertBox.textContent = '';
            alertBox.classList.add('hidden');
        }
    }

    function isTransferManualMode() {
        if (transferWorkType === 'pi_return') return true;
        const manualRadio = document.getElementById('modeManual');
        if (manualRadio && manualRadio.checked) return true;
        const manualSec = document.getElementById('manualSection');
        if (manualSec && !manualSec.classList.contains('hidden')) return true;
        const barcodeSec = document.getElementById('barcodeSection');
        if (barcodeSec && barcodeSec.classList.contains('hidden')) return true;
        return false;
    }

    function focusTransferElement(el) {
        if (!el || el.disabled) return;
        setTimeout(() => {
            el.focus();
            el.select?.();
        }, 40);
    }

    window.focusTransferInitialInput = function () {
        if (window.workMode === 'public') {
            focusTransferElement(document.getElementById('operatorSearchInput'));
        } else if (isTransferManualMode()) {
            focusTransferElement(document.getElementById('drugSearchInput'));
        } else {
            focusTransferElement(document.getElementById('barcodeInput'));
        }
    };

    window.focusTransferAfterOperatorSelected = function () {
        if (isTransferManualMode()) {
            focusTransferElement(document.getElementById('drugSearchInput'));
        } else {
            focusTransferElement(document.getElementById('barcodeInput'));
        }
    };

    function syncDefaultOperator() {
        const empId = (window.currentUser?.empId || '').trim();
        const name = (window.currentUser?.name || '').trim();
        const inputEl = document.getElementById('operatorSearchInput');
        const dispEl = document.getElementById('operatorNameDisplay');

        if (window.workMode === 'public') {
            selectedTransferOperator = null;
            if (inputEl) inputEl.value = '';
            if (dispEl) dispEl.textContent = '公用機台模式：請輸入員編或姓名';
        } else {
            selectedTransferOperator = empId ? { empId, name } : null;
            if (inputEl) inputEl.value = empId ? `${name} (${empId})` : '';
            if (dispEl) dispEl.textContent = empId ? `目前操作藥師：${name} (${empId})` : '';
        }
    }

    window.applyTransWorkModeChange = syncDefaultOperator;

    function resetManualTransferFields() {
        selectedTransferDrug = null;
        drugActiveIdx = -1;
        const drugInp = document.getElementById('drugSearchInput');
        const drugList = document.getElementById('autocomplete-list');
        const qtyInp = document.getElementById('manualQtyInput');
        if (drugInp) drugInp.value = '';
        if (drugList) drugList.innerHTML = '';
        if (qtyInp) qtyInp.value = '';
        document.getElementById('manualQtySection')?.classList.add('hidden');
    }

    function resetPublicOperatorAndFocus() {
        if (window.workMode !== 'public') return false;
        selectedTransferOperator = null;
        opActiveIdx = -1;
        const inp = document.getElementById('operatorSearchInput');
        const list = document.getElementById('operator-autocomplete-list');
        const disp = document.getElementById('operatorNameDisplay');
        if (inp) inp.value = '';
        if (list) list.innerHTML = '';
        if (disp) disp.textContent = '公用機台模式：請輸入員編或姓名';
        focusTransferElement(inp);
        return true;
    }

    async function submitTransferRecord({ drug, qty, inputMode, rawBarcode = '', patientNo = '', prescribeNo = '', prescribeDate = '' }) {
        if (isTransferSubmitting) return false;
        const isPiReturn = transferWorkType === 'pi_return';
        const station = getCurrentStation();
        const outDept = (document.getElementById('outDept')?.value || '').trim();
        const inDept = (document.getElementById('inDept')?.value || '').trim();
        const rawRemark = (document.getElementById('remarkInput')?.value || '').trim();
        const numQty = parseInt(qty, 10);

        if (!outDept || !inDept || outDept === inDept) {
            await Swal.fire('單位設定錯誤', '請選擇不同的撥出單位與撥入單位', 'warning');
            return false;
        }
        const allowedPiDepts = ['急診藥局', '住院藥局'];
        if (isPiReturn && (!allowedPiDepts.includes(outDept) || !allowedPiDepts.includes(inDept))) {
            await Swal.fire('單位限制', '管針調還僅限「住院藥局」與「急診藥局」互調', 'warning');
            return false;
        }
        if (!selectedTransferOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('operatorSearchInput')?.focus();
            return false;
        }
        if (!drug?.inv_code || isNaN(numQty) || numQty <= 0) {
            await Swal.fire('資料不完整', '請選擇藥品並輸入大於 0 的數量', 'warning');
            return false;
        }
        if (numQty > 100000) {
            await Swal.fire('數量超過上限', '單筆調撥數量不可超過 100,000（10 萬）', 'warning');
            return false;
        }
        if (isPiReturn && !isPiCtrlAmpDrug(drug)) {
            await Swal.fire('品項限制', '管針調還僅限選擇管制藥針劑清單（PI 開頭）品項', 'warning');
            return false;
        }

        const isCtrl = isPiReturn ? 1 : (isCtrlDrugItem(drug.inv_code, drug.price_code) ? 1 : 0);

        if (isCtrl === 1 && outDept !== '藥品管理組') {
            let availableBalance = null;
            try {
                const balRes = await API.get('getCtrlRealtimeBalances', { station: outDept });
                const balMap = balRes?.balances || {};
                const invKey = String(drug.inv_code || '').trim().toUpperCase();
                if (Object.prototype.hasOwnProperty.call(balMap, invKey)) {
                    availableBalance = Number(balMap[invKey] ?? 0);
                } else {
                    const matchedKey = Object.keys(balMap).find(k => k.toUpperCase() === invKey);
                    availableBalance = matchedKey ? Number(balMap[matchedKey] ?? 0) : 0;
                }
            } catch (err) {
                await Swal.fire('查詢結存失敗', err.message || `無法取得「${outDept}」的管制藥即時結存量`, 'error');
                return false;
            }

            if (numQty > availableBalance) {
                await Swal.fire(
                    '超過庫別即時結存量',
                    `「${outDept}」的 ${drug.inv_code}（${drug.drug_name || ''}）目前即時結存為 ${availableBalance}，本次調撥數量 ${numQty} 已超過可用結存。`,
                    'warning'
                );
                return false;
            }
        }

        const finalRemark = isPiReturn
            ? (rawRemark ? `${rawRemark}｜管針調還` : '管針調還')
            : rawRemark;

        const qtyInp = document.getElementById('manualQtyInput');
        const barQtyInp = document.getElementById('transferBarcodeQty');
        const barInp = document.getElementById('barcodeInput');
        isTransferSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;
        if (barQtyInp) barQtyInp.disabled = true;

        let succeeded = false;
        try {
            const payload = {
                record_category: '調撥',
                station: station || outDept,
                action_type: isPiReturn ? '管針調還' : '一般調撥',
                out_dept: outDept,
                in_dept: inDept,
                is_ctrl: isCtrl,
                price_code: drug.price_code || '',
                inv_code: drug.inv_code,
                drug_name: drug.drug_name || '',
                quantity: numQty,
                patient_no: patientNo || '',
                prescribe_no: prescribeNo || '',
                prescribe_date: prescribeDate || '',
                input_mode: isPiReturn ? '手動' : inputMode,
                raw_barcode: isPiReturn ? '' : rawBarcode,
                operator_id: selectedTransferOperator.empId,
                operator_name: selectedTransferOperator.name,
                remark: finalRemark
            };

            const createdRes = await API.post('createTransaction', payload);

            if (!isPiReturn && inputMode === '條碼' && rawBarcode) {
                window.recordDuplicateBarcodeSuccess?.('transfer', {
                    id: createdRes?.id ?? '',
                    raw_barcode: rawBarcode,
                    inv_code: drug.inv_code,
                    drug_name: drug.drug_name || ''
                });
            }

            syncAllowCtrlBarcodeUI(false);
            if (isPiReturn) {
                transferWorkType = 'general';
                applyTransferWorkCategoryUI();
            }
            window.applyTransferDefaultDepts();
            await window.loadRecentTwoDaysTransfers();
            succeeded = true;
        } finally {
            isTransferSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
            if (barQtyInp) barQtyInp.disabled = false;
            if (barInp) barInp.disabled = false;
        }

        if (succeeded) {
            const isPublicReset = resetPublicOperatorAndFocus();
            if (!isPublicReset && barInp) {
                barInp.value = '';
                focusTransferElement(barInp);
            }
            return { succeeded: true, isPublicReset };
        }
        return false;
    }

    function renderTransferRowHtml(r) {
        const isVoid = r.record_status === '已作廢';
        const taipeiDt = toTaipeiDateTimeStr(r.created_at);
        const timePart = taipeiDt.split(' ')[1] || taipeiDt;
        const qtyInfo = resolveDisplayQuantityInfo(r, { isReturnTab: false });
        const qtyCls = qtyInfo.isNegative ? 'text-danger' : 'text-success';
        const balHtml = resolveBothSidesBalanceHtml(r);

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const actionHtml = renderActionCellWithSapGuard(r, 'voidRecentTransferRecord');

        return `
            <tr data-id="${API.escapeHtml(String(r.id ?? ''))}" data-raw-barcode="${API.escapeHtml(String(r.raw_barcode || ''))}" data-inv-code="${API.escapeHtml(String(r.inv_code || ''))}" data-drug-name="${API.escapeHtml(String(r.drug_name || ''))}" data-record-status="${API.escapeHtml(String(r.record_status || '正常'))}" class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(taipeiDt)}">${API.escapeHtml(timePart)}</td>
                <td>${window.renderUnitBadgeHtml ? `${window.renderUnitBadgeHtml(r.out_dept)} → ${window.renderUnitBadgeHtml(r.in_dept)}` : `${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}`}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                    ${nonTodayBadge}
                </td>
                <td class="font-monospace small">${API.escapeHtml(orderNo)}</td>
                <td class="font-monospace small">${API.escapeHtml(patientNo)}</td>
                <td class="fw-bold ${qtyCls}">
                    <div class="d-flex align-items-center justify-content-center gap-1">
                        <span>${API.escapeHtml(qtyInfo.text)}</span>
                        ${(!isVoid && !isLockedByAuditOrSap(r))
                            ? `<button type="button" class="btn btn-sm btn-outline-primary py-0 px-1" style="font-size:0.72rem;" onclick="editRecentTransferQty('${escapeJsSingleQuote(r.id)}')">修改</button>`
                            : ''}
                    </div>
                </td>
                <td>${balHtml}</td>
                <td>${API.escapeHtml(r.operator_name || '-')}</td>
                <td>
                    <span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                </td>
                <td>${actionHtml}</td>
            </tr>
        `;
    }

    function renderRecentTwoDaysTable() {
        const tbody = document.getElementById('recentTwoDaysTransferBody');
        const badge = document.getElementById('transDayDateBadge');
        const countBadge = document.getElementById('transQueueCount');
        if (!tbody) return;

        const station = getCurrentStation();
        const todayStr = getTaipeiDateStr(0);
        const targetDate = getTaipeiDateStr(selectedTransDayOffset);
        if (badge) badge.textContent = targetDate;

        const kw = (document.getElementById('transFilterInput')?.value || '').trim().toUpperCase();

        const dayRows = (allTwoDaysTransfers || []).filter(r => {
            if (!isTransferRelatedToLoginStation(r, station)) return false;
            const dStr = toTaipeiDateTimeStr(r.created_at).substring(0, 10);
            if (dStr !== targetDate) return false;
            if (!kw) return true;
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''} ${r.record_status || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''} ${r.action_type || ''}`.toUpperCase();
            return hay.includes(kw);
        });

        if (countBadge) countBadge.textContent = `${dayRows.length} 筆`;

        tbody.innerHTML = dayRows.map(r => renderTransferRowHtml(r)).join('')
            || `<tr><td colspan="10" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無與「${API.escapeHtml(station || '本單位')}」相關的調撥紀錄</td></tr>`;
    }

    window.recentTransferList = [];

    window.loadRecentTwoDaysTransfers = async function () {
        const startDate = getTaipeiDateStr(1);
        const endDate = getTaipeiDateStr(0);
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '全部'
            });
            allTwoDaysTransfers = Array.isArray(rows) ? rows : [];
            window.recentTransferList = allTwoDaysTransfers;
            renderRecentTwoDaysTable();
        } catch (err) {
            console.warn('載入近兩日調撥紀錄失敗:', err);
        }
    };

    window.voidRecentTransferRecord = async function (id) {
        if (isTransferVoiding) return;
        const target = allTwoDaysTransfers.find(r => String(r.id) === String(id));
        if (target && isLockedByAuditOrSap(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已有覆核或 SAP 處理進度，不可作廢', 'warning');
            return;
        }

        isTransferVoiding = true;
        try {
            const ask = await Swal.fire({
                title: '作廢調撥紀錄',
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
            await window.loadRecentTwoDaysTransfers();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        } finally {
            isTransferVoiding = false;
        }
    };

    window.editRecentTransferQty = async function (id) {
        if (isTransferVoiding || isTransferSubmitting) return;
        const target = allTwoDaysTransfers.find(r => String(r.id) === String(id));
        if (!target) return;

        if (target.record_status === '已作廢') {
            await Swal.fire('無法修改', '此筆紀錄已作廢，不可修改數量', 'warning');
            return;
        }
        if (isLockedByAuditOrSap(target)) {
            await Swal.fire('無法修改', '此筆紀錄已有覆核或 SAP 處理進度，不可修改數量', 'warning');
            return;
        }

        const oldQty = Math.abs(Number(target.quantity ?? 0));
        const res = await Swal.fire({
            title: '修改調撥數量',
            html: `
                <div class="text-start small mb-2">
                    <div><strong>藥品：</strong>${API.escapeHtml(target.inv_code || '')} - ${API.escapeHtml(target.drug_name || '')}</div>
                    <div><strong>流向：</strong>${API.escapeHtml(target.out_dept || '-')} → ${API.escapeHtml(target.in_dept || '-')}</div>
                    <div><strong>原數量：</strong><span class="fw-bold text-primary">${oldQty}</span></div>
                </div>
                <input type="number" id="swalEditTransferQtyInput" class="form-control text-center font-monospace fw-bold" min="1" max="100000" step="1" value="${oldQty}" placeholder="請輸入 1 ~ 100000">
            `,
            showCancelButton: true,
            confirmButtonText: '確認修改',
            cancelButtonText: '取消',
            confirmButtonColor: '#6f42c1',
            didOpen: () => {
                const inp = document.getElementById('swalEditTransferQtyInput');
                inp?.focus();
                inp?.select();
            },
            preConfirm: () => {
                const raw = String(document.getElementById('swalEditTransferQtyInput')?.value || '').trim();
                if (!/^\d+$/.test(raw)) {
                    Swal.showValidationMessage('請輸入正整數');
                    return false;
                }
                const n = parseInt(raw, 10);
                if (isNaN(n) || n <= 0) {
                    Swal.showValidationMessage('數量必須大於 0');
                    return false;
                }
                if (n > 100000) {
                    Swal.showValidationMessage('單筆調撥數量不可超過 100,000（10 萬）');
                    return false;
                }
                return n;
            }
        });

        if (!res.isConfirmed || !res.value || res.value === oldQty) return;

        const nextQty = res.value;
        isTransferSubmitting = true;
        try {
            await API.post('updateTransactionStatus', {
                id: target.id,
                mode: 'edit',
                quantity: nextQty,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            await window.loadRecentTwoDaysTransfers();
            await Swal.fire({
                icon: 'success',
                title: `已修改數量為 ${nextQty}`,
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('修改失敗', err.message || '無法修改數量', 'error');
        } finally {
            isTransferSubmitting = false;
        }
    };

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

    function selectTransferDrugItem(d, drugInp, drugList) {
        selectedTransferDrug = d;
        drugActiveIdx = -1;
        if (drugInp) drugInp.value = `${d.inv_code} - ${d.drug_name}`;
        if (drugList) drugList.innerHTML = '';
        const qtySec = document.getElementById('manualQtySection');
        const selLbl = document.getElementById('manualSelectedDrug');
        if (selLbl) selLbl.textContent = `${d.inv_code} - ${d.drug_name}`;
        qtySec?.classList.remove('hidden');
        document.getElementById('manualQtyInput')?.focus();
    }

    window.initTransferModule = function () {
        captureFullDeptSnapshotIfValid(document.getElementById('outDept'));
        transferWorkType = 'general';
        applyTransferWorkCategoryUI();
        syncAllowCtrlBarcodeUI(false);
        window.applyTransferDefaultDepts();
        syncDefaultOperator();
        window.loadRecentTwoDaysTransfers();
        window.focusTransferInitialInput();
    };

    document.addEventListener('DOMContentLoaded', () => {
        captureFullDeptSnapshotIfValid(document.getElementById('outDept'));

        syncAllowCtrlBarcodeUI(false);

        document.getElementById('transferModeGeneral')?.addEventListener('change', () => {
            transferWorkType = 'general';
            applyTransferWorkCategoryUI();
            window.applyTransferDefaultDepts();
            window.focusTransferInitialInput();
        });

        document.getElementById('transferModePiReturn')?.addEventListener('change', () => {
            transferWorkType = 'pi_return';
            applyTransferWorkCategoryUI();
            window.applyTransferDefaultDepts();
            focusTransferElement(document.getElementById('drugSearchInput'));
        });

        document.getElementById('allowCtrlBarcodeSwitch')?.addEventListener('change', (e) => {
            syncAllowCtrlBarcodeUI(e.target.checked);
        });

        document.getElementById('outDept')?.addEventListener('change', checkTransferDeptAlert);
        document.getElementById('inDept')?.addEventListener('change', checkTransferDeptAlert);
        document.getElementById('transFilterInput')?.addEventListener('input', renderRecentTwoDaysTable);

        document.getElementById('transRefreshBtn')?.addEventListener('click', () => {
            window.loadRecentTwoDaysTransfers?.();
        });

        document.getElementById('transDayTodayBtn')?.addEventListener('click', () => {
            selectedTransDayOffset = 0;
            document.getElementById('transDayTodayBtn')?.classList.add('btn-primary', 'active');
            document.getElementById('transDayTodayBtn')?.classList.remove('btn-outline-primary');
            document.getElementById('transDayYesterdayBtn')?.classList.remove('btn-primary', 'active');
            document.getElementById('transDayYesterdayBtn')?.classList.add('btn-outline-primary');
            renderRecentTwoDaysTable();
        });

        document.getElementById('transDayYesterdayBtn')?.addEventListener('click', () => {
            selectedTransDayOffset = 1;
            document.getElementById('transDayYesterdayBtn')?.classList.add('btn-primary', 'active');
            document.getElementById('transDayYesterdayBtn')?.classList.remove('btn-outline-primary');
            document.getElementById('transDayTodayBtn')?.classList.remove('btn-primary', 'active');
            document.getElementById('transDayTodayBtn')?.classList.add('btn-outline-primary');
            renderRecentTwoDaysTable();
        });

        document.getElementById('modeBarcode')?.addEventListener('change', () => {
            if (transferWorkType === 'pi_return') return;
            document.getElementById('barcodeSection')?.classList.remove('hidden');
            document.getElementById('manualSection')?.classList.add('hidden');
            focusTransferElement(document.getElementById('barcodeInput'));
        });

        document.getElementById('modeManual')?.addEventListener('change', () => {
            resetTransferBarcodeConfirm();
            document.getElementById('barcodeSection')?.classList.add('hidden');
            document.getElementById('manualSection')?.classList.remove('hidden');
            focusTransferElement(document.getElementById('drugSearchInput'));
        });

        document.getElementById('transferCancelBarcodeBtn')?.addEventListener('click', () => {
            resetTransferBarcodeConfirm();
            const barInp = document.getElementById('barcodeInput');
            if (barInp) barInp.value = '';
            setTimeout(() => { barInp?.focus(); }, 0);
        });

        document.getElementById('resetOperatorBtn')?.addEventListener('click', () => {
            selectedTransferOperator = null;
            opActiveIdx = -1;
            const inp = document.getElementById('operatorSearchInput');
            const list = document.getElementById('operator-autocomplete-list');
            const disp = document.getElementById('operatorNameDisplay');
            if (inp) inp.value = '';
            if (list) list.innerHTML = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('operatorSearchInput');
        const opList = document.getElementById('operator-autocomplete-list');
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
                    selectedTransferOperator = { empId: u.user_id, name: u.name };
                    opInp.value = `${u.name} (${u.user_id})`;
                    const disp = document.getElementById('operatorNameDisplay');
                    if (disp) disp.textContent = `已選藥師：${u.name} (${u.user_id})`;
                    opList.innerHTML = '';
                    opActiveIdx = -1;
                    window.focusTransferAfterOperatorSelected();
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

        const drugInp = document.getElementById('drugSearchInput');
        const drugList = document.getElementById('autocomplete-list');
        drugInp?.addEventListener('input', () => {
            const q = drugInp.value.trim().toUpperCase();
            drugActiveIdx = -1;
            if (!drugList) return;
            drugList.innerHTML = '';
            const pool = getSearchableDrugPool();
            if (!q && transferWorkType !== 'pi_return') return;
            const matches = (q
                ? pool.filter(d =>
                    (d.price_code || '').toUpperCase().includes(q) ||
                    (d.inv_code || '').toUpperCase().includes(q) ||
                    (d.drug_name || '').toUpperCase().includes(q)
                )
                : pool
            ).slice(0, 15);

            matches.forEach((d, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong>｜${API.escapeHtml(d.drug_name)}`;
                div.addEventListener('click', () => selectTransferDrugItem(d, drugInp, drugList));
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

        drugInp?.addEventListener('focus', () => {
            if (transferWorkType === 'pi_return' && drugInp && !drugInp.value.trim()) {
                drugInp.dispatchEvent(new Event('input'));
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

        async function handleManualTransferSubmit() {
            if (isTransferSubmitting) return;
            const qtyInp = document.getElementById('manualQtyInput');
            const submitBtn = document.getElementById('manualQtySubmitBtn');
            const qty = parseInt(qtyInp?.value, 10);
            if (!selectedTransferDrug || isNaN(qty) || qty <= 0) {
                await Swal.fire('數量無效', '請輸入大於 0 的調撥數量', 'warning');
                qtyInp?.focus();
                return;
            }
            const wasPiReturn = transferWorkType === 'pi_return';
            if (submitBtn) submitBtn.disabled = true;
            try {
                const res = await submitTransferRecord({ drug: selectedTransferDrug, qty, inputMode: '手動' });
                resetManualTransferFields();
                if (!res?.isPublicReset) {
                    if (wasPiReturn) {
                        document.getElementById('barcodeInput')?.focus();
                    } else {
                        drugInp?.focus();
                    }
                }
            } catch (err) {
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        }

        document.getElementById('manualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            await handleManualTransferSubmit();
        });
        document.getElementById('manualQtySubmitBtn')?.addEventListener('click', handleManualTransferSubmit);

        const barInp = document.getElementById('barcodeInput');
        const barHost = document.getElementById('barcodeSection');
        const transferScanLock = window.BarcodeFastQueue?.createLock({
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
            if (isTransferSubmitting || barInp.readOnly) return;

            const parsed = parseBarcodeSegments(e.target.value);
            const raw = parsed.clean;
            if (!raw) return;

            let clearAfterUnlock = false;
            let selectAfterUnlock = false;
            let focusQtyAfterUnlock = false;

            const runParse = async () => {
                if (parsed.isBurstDuplicate) {
                    await Swal.fire({
                        icon: 'info',
                        title: '偵測到同時間刷入兩次相同條碼',
                        html: `已自動拆出第一筆條碼進行判讀：<div class="font-monospace small mt-1">${API.escapeHtml(raw)}</div>`,
                        timer: 1300,
                        showConfirmButton: false
                    });
                }

                const found = findDrugFromAllMaster(raw);
                if (!found) {
                    selectAfterUnlock = true;
                    await Swal.fire('查無藥品', `找不到條碼或代碼「${API.escapeHtml(raw)}」`, 'warning');
                    return;
                }

                if (!allowCtrlBarcode && isCtrlDrugItem(found.inv_code, found.price_code)) {
                    selectAfterUnlock = true;
                    await Swal.fire(
                        '管制藥條碼未開放',
                        `此品項為管制藥（${API.escapeHtml(found.inv_code)} - ${API.escapeHtml(found.drug_name || '')}），目前為預設不可刷入狀態；若需調撥請先開啟「開放管制藥」開關。`,
                        'warning'
                    );
                    return;
                }

                const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('transfer', raw, {
                    inv_code: found.inv_code,
                    drug_name: found.drug_name || ''
                });
                if (canProceed === false) {
                    clearAfterUnlock = true;
                    return;
                }

                const parsedQty = parseInt(parsed.qtyCandidate, 10);
                const defaultQty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;
                const prescribeDate = extractPrescribeDateFromBarcode(raw);

                parsedTransferBarcodeData = {
                    drug: found,
                    rawBarcode: raw,
                    patientNo: parsed.patientNo,
                    prescribeNo: parsed.orderNo,
                    prescribeDate
                };

                const drugLbl = document.getElementById('transferParsedDrug');
                const patLbl = document.getElementById('transferParsedPatient');
                const preLbl = document.getElementById('transferParsedPrescribe');
                const dateLbl = document.getElementById('transferParsedDate');
                const qtyInp = document.getElementById('transferBarcodeQty');

                if (drugLbl) drugLbl.textContent = `${found.inv_code} - ${found.drug_name}`;
                if (patLbl) patLbl.textContent = parsed.patientNo || '-';
                if (preLbl) preLbl.textContent = parsed.orderNo || '-';
                if (dateLbl) dateLbl.textContent = prescribeDate || '-';
                if (qtyInp) qtyInp.value = String(defaultQty);

                document.getElementById('transferBarcodeConfirmSection')?.classList.remove('hidden');
                focusQtyAfterUnlock = true;
            };

            if (transferScanLock) {
                await transferScanLock.run(runParse, { text: '判讀條碼卡控中...' });
            } else {
                await runParse();
            }

            if (clearAfterUnlock && barInp) {
                barInp.value = '';
            }
            if (focusQtyAfterUnlock) {
                const qtyInp = document.getElementById('transferBarcodeQty');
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

        async function handleBarcodeTransferQtySubmit() {
            if (isTransferSubmitting) return;
            if (!parsedTransferBarcodeData?.drug) return;
            const qtyInp = document.getElementById('transferBarcodeQty');
            const submitBtn = document.getElementById('transferBarcodeSubmitBtn');
            const qty = parseInt(qtyInp?.value, 10);
            if (isNaN(qty) || qty <= 0) {
                await Swal.fire('數量無效', '請輸入大於 0 的調撥數量', 'warning');
                qtyInp?.focus();
                return;
            }

            if (submitBtn) submitBtn.disabled = true;
            transferScanLock?.lock('調撥紀錄寫入中...');
            try {
                const res = await submitTransferRecord({
                    drug: parsedTransferBarcodeData.drug,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: parsedTransferBarcodeData.rawBarcode,
                    patientNo: parsedTransferBarcodeData.patientNo,
                    prescribeNo: parsedTransferBarcodeData.prescribeNo,
                    prescribeDate: parsedTransferBarcodeData.prescribeDate
                });
                resetTransferBarcodeConfirm();
                transferScanLock?.unlock({ clearInput: Boolean(res?.succeeded), focusInput: false });
                if (!res?.isPublicReset && barInp) {
                    setTimeout(() => { barInp.focus(); }, 0);
                }
            } catch (err) {
                transferScanLock?.unlock({ clearInput: false, focusInput: false });
                setTimeout(() => { qtyInp?.focus(); qtyInp?.select?.(); }, 0);
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        }

        document.getElementById('transferBarcodeQty')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            await handleBarcodeTransferQtySubmit();
        });
        document.getElementById('transferBarcodeSubmitBtn')?.addEventListener('click', handleBarcodeTransferQtySubmit);
    });
})();
