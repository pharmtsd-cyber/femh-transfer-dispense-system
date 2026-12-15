// js/transfer.js
(function () {
    let allTwoDaysTransfers = [];
    let selectedTransDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedTransferDrug = null;
    let selectedTransferOperator = null;
    let allowCtrlBarcode = false;
    let isTransferSubmitting = false;
    let isTransferVoiding = false;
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
        let s = String(raw || '');
        const fullToHalfMap = {
            '；': ';', '：': ':', '－': '-', '＿': '_', '＊': '*', '＋': '+',
            '／': '/', '．': '.', '，': ',', '（': '(', '）': ')', ' ': ' '
        };
        s = s.replace(/[；：－＿＊＋／．，（） ]/g, ch => fullToHalfMap[ch] || ch);
        s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
        s = s.replace(/[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9]/g, '');
        return s.trim();
    }

    function parseBarcodeSegments(rawBarcode) {
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        return {
            clean,
            parts,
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
        const clean = sanitizeBarcodeText(rawBarcode);
        if (!clean) return '';
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);

        for (const seg of parts.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of parts.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarDate(mDate[1], mDate[2], mDate[3])) {
                return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
            }
        }
        return '';
    }

    function findDrugFromAllMaster(rawBarcode) {
        const { clean, parts, codeCandidate } = parseBarcodeSegments(rawBarcode);
        const candidates = Array.from(new Set([
            codeCandidate,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const masterList = window.realDrugDB || [];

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

    window.resetTransferCtrlBarcodeLock = function () {
        syncAllowCtrlBarcodeUI(false);
    };

    function getCurrentStation() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function isTransferRelatedToLoginStation(r, station) {
        if (!station) return true;
        const st = String(r.station || '').trim();
        const outD = String(r.out_dept || '').trim();
        const inD = String(r.in_dept || '').trim();
        return outD === station || inD === station || st === station;
    }

    function isEnteredSapRecord(r) {
        const sapSt = String(r?.sap_status || '').trim();
        return sapSt === '已輸入SAP' || sapSt === '已覆核';
    }

    function renderActionCellWithSapGuard(r, voidFnName) {
        if (r.record_status === '已作廢') {
            const voidDt = toTaipeiDateTimeStr(r.updated_at || '');
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(voidDt)}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`;
        }

        if (isEnteredSapRecord(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const sapReason = String(r.sap_reason || '').trim();
            return `
                <div><span class="badge bg-success">${API.escapeHtml(sapSt)}</span></div>
                ${sapReason ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">備註：${API.escapeHtml(sapReason)}</div>` : ''}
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
        if (badge && station) badge.textContent = station;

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
        const expectedOut = Array.from(document.getElementById('outDept')?.options || []).some(o => o.value === DEFAULT_OUT_DEPT)
            ? DEFAULT_OUT_DEPT
            : (outVal || '');
        const expectedIn = getDefaultInDept(station);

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
        const station = getCurrentStation();
        const outDept = (document.getElementById('outDept')?.value || '').trim();
        const inDept = (document.getElementById('inDept')?.value || '').trim();
        const remark = (document.getElementById('remarkInput')?.value || '').trim();
        const numQty = parseInt(qty, 10);

        if (!outDept || !inDept || outDept === inDept) {
            await Swal.fire('單位設定錯誤', '請選擇不同的撥出單位與撥入單位', 'warning');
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

        const isCtrl = isCtrlDrugItem(drug.inv_code, drug.price_code) ? 1 : 0;

        if (isCtrl === 1) {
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

        const qtyInp = document.getElementById('manualQtyInput');
        const barInp = document.getElementById('barcodeInput');
        isTransferSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;

        let succeeded = false;
        try {
            const createdRes = await API.post('createTransaction', {
                record_category: '調撥',
                station: station || outDept,
                action_type: '一般調撥',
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
                input_mode: inputMode,
                raw_barcode: rawBarcode,
                operator_id: selectedTransferOperator.empId,
                operator_name: selectedTransferOperator.name,
                remark
            });

            if (inputMode === '條碼' && rawBarcode) {
                window.recordDuplicateBarcodeSuccess?.('transfer', {
                    id: createdRes?.id ?? '',
                    raw_barcode: rawBarcode,
                    inv_code: drug.inv_code,
                    drug_name: drug.drug_name || ''
                });
            }

            syncAllowCtrlBarcodeUI(false);
            window.applyTransferDefaultDepts();
            await window.loadRecentTwoDaysTransfers();
            succeeded = true;
        } finally {
            isTransferSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
            if (barInp) barInp.disabled = false;
        }

        if (succeeded) {
            const isPublicReset = resetPublicOperatorAndFocus();
            if (!isPublicReset && inputMode === '條碼' && barInp) {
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
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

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
                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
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
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''} ${r.record_status || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''}`.toUpperCase();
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
        if (target && isEnteredSapRecord(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已入 SAP，不可作廢', 'warning');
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
        syncAllowCtrlBarcodeUI(false);
        window.applyTransferDefaultDepts();
        syncDefaultOperator();
        window.loadRecentTwoDaysTransfers();
        window.focusTransferInitialInput();
    };

    document.addEventListener('DOMContentLoaded', () => {
        syncAllowCtrlBarcodeUI(false);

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
            document.getElementById('barcodeSection')?.classList.remove('hidden');
            document.getElementById('manualSection')?.classList.add('hidden');
            focusTransferElement(document.getElementById('barcodeInput'));
        });

        document.getElementById('modeManual')?.addEventListener('change', () => {
            document.getElementById('barcodeSection')?.classList.add('hidden');
            document.getElementById('manualSection')?.classList.remove('hidden');
            focusTransferElement(document.getElementById('drugSearchInput'));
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
            if (!q) return;
            const matches = (window.realDrugDB || []).filter(d =>
                (d.price_code || '').toUpperCase().includes(q) ||
                (d.inv_code || '').toUpperCase().includes(q) ||
                (d.drug_name || '').toUpperCase().includes(q)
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

        document.getElementById('manualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isTransferSubmitting) return;
            const qty = parseInt(e.target.value, 10);
            if (!selectedTransferDrug || isNaN(qty) || qty <= 0) return;
            try {
                const res = await submitTransferRecord({ drug: selectedTransferDrug, qty, inputMode: '手動' });
                resetManualTransferFields();
                if (!res?.isPublicReset) {
                    drugInp?.focus();
                }
            } catch (err) {
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            }
        });

        const barInp = document.getElementById('barcodeInput');
        barInp?.addEventListener('input', () => {
            const cleaned = sanitizeBarcodeText(barInp.value);
            if (barInp.value !== cleaned) {
                barInp.value = cleaned;
            }
        });

        barInp?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isTransferSubmitting) return;
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findDrugFromAllMaster(raw);
            if (!found) {
                await Swal.fire('查無藥品', `找不到條碼或代碼「${API.escapeHtml(raw)}」`, 'warning');
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                return;
            }

            if (!allowCtrlBarcode && isCtrlDrugItem(found.inv_code, found.price_code)) {
                await Swal.fire(
                    '管制藥條碼未開放',
                    `此品項為管制藥（${API.escapeHtml(found.inv_code)} - ${API.escapeHtml(found.drug_name || '')}），目前為預設不可刷入狀態；若需調撥請先開啟「開放管制藥」開關。`,
                    'warning'
                );
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                return;
            }

            const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('transfer', raw, {
                inv_code: found.inv_code,
                drug_name: found.drug_name || ''
            });
            if (canProceed === false) {
                e.target.value = '';
                setTimeout(() => { e.target.focus(); }, 0);
                return;
            }

            const parsed = parseBarcodeSegments(raw);
            const parsedQty = parseInt(parsed.qtyCandidate, 10);
            const qty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;
            const prescribeDate = extractPrescribeDateFromBarcode(raw);

            try {
                await submitTransferRecord({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    patientNo: parsed.patientNo,
                    prescribeNo: parsed.orderNo,
                    prescribeDate
                });
                e.target.value = '';
                setTimeout(() => { e.target.focus(); }, 0);
            } catch (err) {
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            }
        });
    });
})();
```[cite: 8]

---

### 2. 更新後的完整 `js/ctrl_drug.js`

```javascript
// js/ctrl_drug.js
(function () {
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
        let s = String(raw || '');
        const fullToHalfMap = {
            '；': ';', '：': ':', '－': '-', '＿': '_', '＊': '*', '＋': '+',
            '／': '/', '．': '.', '，': ',', '（': '(', '）': ')', ' ': ' '
        };
        s = s.replace(/[；：－＿＊＋／．，（） ]/g, ch => fullToHalfMap[ch] || ch);
        s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
        s = s.replace(/[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9]/g, '');
        return s.trim();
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
        const clean = sanitizeBarcodeText(rawBarcode);
        if (!clean) return '';
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);

        for (const seg of parts.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of parts.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarDate(mDate[1], mDate[2], mDate[3])) {
                return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
            }
        }
        return '';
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
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        const candidates = Array.from(new Set([
            parts[1] || clean,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const activeCtrlList = getActiveCtrlDrugsOnly();

        for (const cand of candidates) {
            const byBarcode = activeCtrlList.find(d =>
                Array.isArray(d.barcodes) && d.barcodes.some(b => String(b.barcode || '').trim().toUpperCase() === cand)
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
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        const candidates = Array.from(new Set([
            parts[1] || clean,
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

    function isEnteredSapRecord(r) {
        const sapSt = String(r?.sap_status || '').trim();
        return sapSt === '已輸入SAP' || sapSt === '已覆核';
    }

    function renderActionCellWithSapGuard(r, voidFnName) {
        if (r.record_status === '已作廢') {
            const voidDt = toTaipeiTimeStr(r.updated_at || '');
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(voidDt)}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`;
        }

        if (isEnteredSapRecord(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const sapReason = String(r.sap_reason || '').trim();
            return `
                <div><span class="badge bg-success">${API.escapeHtml(sapSt)}</span></div>
                ${sapReason ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">備註：${API.escapeHtml(sapReason)}</div>` : ''}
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
        const piReturnBox = document.getElementById('ctrlIpdPiReturnScopeBox');
        const barcodeSec = document.getElementById('ctrlBarcodeSection');
        const manualSec = document.getElementById('ctrlManualSection');
        const modeBarcodeRadio = document.getElementById('ctrlModeBarcode');
        const modeManualRadio = document.getElementById('ctrlModeManual');
        const titleEl = document.getElementById('ctrlIpdBatchTitle');
        const subHintEl = document.getElementById('ctrlIpdBatchSubHint');
        const drugInp = document.getElementById('ctrlDrugSearchInput');

        piReturnBox?.classList.add('hidden');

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
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const qtyNum = Number(r.quantity ?? 0);
        const qtyCls = qtyNum > 0 ? 'text-success' : 'text-danger';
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
                <td class="fw-bold ${qtyCls}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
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
        if (target && isEnteredSapRecord(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已入 SAP，不可作廢', 'warning');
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
        barInp?.addEventListener('input', () => {
            const cleaned = sanitizeBarcodeText(barInp.value);
            if (barInp.value !== cleaned) {
                barInp.value = cleaned;
            }
        });

        barInp?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isDispenseSubmitting) return;
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findActiveCtrlDrugByCodeOrBarcode(raw);
            if (!found) {
                const msg = isInAllMasterNonCtrl(raw)
                    ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥調劑僅限管制藥品項。`
                    : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                await Swal.fire('非管制藥或查無品項', msg, 'warning');
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                return;
            }

            const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('ctrl-drug', raw, {
                inv_code: found.inv_code,
                drug_name: found.drug_name || ''
            });
            if (canProceed === false) {
                e.target.value = '';
                setTimeout(() => { e.target.focus(); }, 0);
                return;
            }

            const parts = raw.split(';').map(p => p.trim()).filter(Boolean);
            const patientNo = parts[0] || '';
            const prescribeNo = parts[2] || '';
            const parsedQty = parseInt(parts[3] || '', 10);
            const qty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;
            const prescribeDate = extractPrescribeDateFromBarcode(raw) || getTaipeiDateStr(0);

            try {
                const res = await submitCtrlDispense({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    prescribeDate,
                    patientNo,
                    prescribeNo
                });
                e.target.value = '';
                if (!res?.isPublicReset) {
                    setTimeout(() => { e.target.focus(); }, 0);
                }
            } catch (err) {
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                await Swal.fire('調劑失敗', err.message || '寫入失敗', 'error');
            }
        });

        document.getElementById('ctrlManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isDispenseSubmitting) return;
            const qty = parseInt(e.target.value, 10);
            if (!selectedCtrlDrug || isNaN(qty) || qty <= 0) return;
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
            }
        });
    });
})();
```[cite: 9]

---

### 3. 更新後的完整 `js/ctrl_return.js`

```javascript
// js/ctrl_return.js
(function () {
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
        let s = String(raw || '');
        const fullToHalfMap = {
            '；': ';', '：': ':', '－': '-', '＿': '_', '＊': '*', '＋': '+',
            '／': '/', '．': '.', '，': ',', '（': '(', '）': ')', ' ': ' '
        };
        s = s.replace(/[；：－＿＊＋／．，（） ]/g, ch => fullToHalfMap[ch] || ch);
        s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
        s = s.replace(/[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9]/g, '');
        return s.trim();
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
        const clean = sanitizeBarcodeText(rawBarcode);
        if (!clean) return '';
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);

        for (const seg of parts.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of parts.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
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
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        const candidates = Array.from(new Set([
            parts[1] || clean,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const activeCtrlList = getActiveCtrlDrugsOnly();

        for (const cand of candidates) {
            const byBarcode = activeCtrlList.find(d =>
                Array.isArray(d.barcodes) && d.barcodes.some(b => String(b.barcode || '').trim().toUpperCase() === cand)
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
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        const candidates = Array.from(new Set([
            parts[1] || clean,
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

    function isEnteredSapRecord(r) {
        const sapSt = String(r?.sap_status || '').trim();
        return sapSt === '已輸入SAP' || sapSt === '已覆核';
    }

    function renderActionCellWithSapGuard(r, voidFnName) {
        if (r.record_status === '已作廢') {
            const voidDt = toTaipeiTimeStr(r.updated_at || '');
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(voidDt)}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`;
        }

        if (isEnteredSapRecord(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const sapReason = String(r.sap_reason || '').trim();
            return `
                <div><span class="badge bg-success">${API.escapeHtml(sapSt)}</span></div>
                ${sapReason ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">備註：${API.escapeHtml(sapReason)}</div>` : ''}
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
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const qtyNum = Number(r.quantity ?? 0);
        const qtyDisplay = isTransferRecord(r)
            ? (qtyNum > 0 ? `+${qtyNum}` : `${qtyNum}`)
            : `+${Math.abs(qtyNum)}`;
        const qtyCls = qtyNum < 0 ? 'text-danger' : 'text-success';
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
                <td class="fw-bold ${qtyCls}">${API.escapeHtml(qtyDisplay)}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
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
        if (target && isEnteredSapRecord(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已入 SAP，不可作廢', 'warning');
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
        isReturnSubmitting = true;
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
        });

        document.getElementById('ctrlRetModeManual')?.addEventListener('change', () => {
            document.getElementById('ctrlRetBarcodeSection')?.classList.add('hidden');
            document.getElementById('ctrlRetManualSection')?.classList.remove('hidden');
            resetRetBarcodeConfirm();
            const pDateEl = document.getElementById('ctrlRetManualPrescribeDate');
            if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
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
        barInp?.addEventListener('input', () => {
            const cleaned = sanitizeBarcodeText(barInp.value);
            if (barInp.value !== cleaned) {
                barInp.value = cleaned;
            }
        });

        barInp?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isReturnSubmitting) return;
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findActiveCtrlDrugByCodeOrBarcode(raw);
            if (!found) {
                const msg = isInAllMasterNonCtrl(raw)
                    ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥退藥僅限管制藥品項。`
                    : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                await Swal.fire('非管制藥或查無品項', msg, 'warning');
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                return;
            }

            const canProceed = await window.checkDuplicateBarcodeBeforeProceed?.('ctrl-return', raw, {
                inv_code: found.inv_code,
                drug_name: found.drug_name || ''
            });
            if (canProceed === false) {
                e.target.value = '';
                setTimeout(() => { e.target.focus(); }, 0);
                return;
            }

            const parts = raw.split(';').map(p => p.trim()).filter(Boolean);
            const patientNo = parts[0] || '';
            const prescribeNo = parts[2] || '';
            const parsedQty = parseInt(parts[3] || '', 10);
            const defaultQty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;
            const parsedPrescribeDate = extractPrescribeDateFromBarcode(raw) || getTaipeiDateStr(0);

            parsedRetBarcodeData = {
                drug: found,
                rawBarcode: raw,
                patientNo,
                prescribeNo,
                prescribeDate: parsedPrescribeDate
            };

            const drugLbl = document.getElementById('ctrlRetParsedDrug');
            const patLbl = document.getElementById('ctrlRetParsedPatient');
            const preLbl = document.getElementById('ctrlRetParsedPrescribe');
            const dateLbl = document.getElementById('ctrlRetParsedDate');
            const qtyInp = document.getElementById('ctrlRetBarcodeQty');

            if (drugLbl) drugLbl.textContent = `${found.inv_code} - ${found.drug_name}`;
            if (patLbl) patLbl.textContent = patientNo || '-';
            if (preLbl) preLbl.textContent = prescribeNo || '-';
            if (dateLbl) dateLbl.textContent = parsedRetBarcodeData.prescribeDate;
            if (qtyInp) qtyInp.value = String(defaultQty);

            document.getElementById('ctrlRetBarcodeConfirmSection')?.classList.remove('hidden');
            setTimeout(() => {
                qtyInp?.focus();
                qtyInp?.select?.();
            }, 0);
        });

        document.getElementById('ctrlRetBarcodeQty')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isReturnSubmitting) return;
            if (!parsedRetBarcodeData?.drug) return;
            const qty = parseInt(e.target.value, 10);
            if (isNaN(qty) || qty <= 0) return;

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
                if (!res?.isPublicReset && barInp) {
                    barInp.value = '';
                    setTimeout(() => { barInp.focus(); }, 0);
                }
            } catch (err) {
                setTimeout(() => { e.target.focus(); e.target.select?.(); }, 0);
                await Swal.fire('退藥失敗', err.message || '寫入失敗', 'error');
            }
        });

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

        document.getElementById('ctrlRetManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isReturnSubmitting) return;
            const qty = parseInt(e.target.value, 10);
            if (!selectedRetDrug || isNaN(qty) || qty <= 0) return;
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
            }
        });
    });
})();
