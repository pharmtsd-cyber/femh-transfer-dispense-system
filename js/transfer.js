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

    async function submitTransferRecord({ drug, qty, inputMode, rawBarcode = '', patientNo = '', prescribeNo = '' }) {
        if (isTransferSubmitting) return;
        const station = getCurrentStation();
        const outDept = (document.getElementById('outDept')?.value || '').trim();
        const inDept = (document.getElementById('inDept')?.value || '').trim();
        const remark = (document.getElementById('remarkInput')?.value || '').trim();
        const numQty = parseInt(qty, 10);

        if (!outDept || !inDept || outDept === inDept) {
            await Swal.fire('單位設定錯誤', '請選擇不同的撥出單位與撥入單位', 'warning');
            return;
        }
        if (!selectedTransferOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('operatorSearchInput')?.focus();
            return;
        }
        if (!drug?.inv_code || isNaN(numQty) || numQty <= 0) {
            await Swal.fire('資料不完整', '請選擇藥品並輸入大於 0 的數量', 'warning');
            return;
        }

        if (typeof window.validateTransferWithStorage === 'function') {
            const allowed = await window.validateTransferWithStorage({
                out_dept: outDept,
                in_dept: inDept,
                inv_code: drug.inv_code,
                price_code: drug.price_code || '',
                drug_name: drug.drug_name || '',
                action_type: '一般調撥',
                quantity: numQty,
                input_mode: inputMode
            });
            if (!allowed) return;
        }

        const qtyInp = document.getElementById('manualQtyInput');
        const barInp = document.getElementById('barcodeInput');
        isTransferSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;
        if (barInp) barInp.disabled = true;
        try {
            const isCtrl = isCtrlDrugItem(drug.inv_code, drug.price_code) ? 1 : 0;

            await API.post('createTransaction', {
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
                input_mode: inputMode,
                raw_barcode: rawBarcode,
                operator_id: selectedTransferOperator.empId,
                operator_name: selectedTransferOperator.name,
                remark
            });

            syncAllowCtrlBarcodeUI(false);
            window.applyTransferDefaultDepts();
            await window.loadRecentTwoDaysTransfers();
        } finally {
            isTransferSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
            if (barInp) barInp.disabled = false;
        }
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
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(taipeiDt)}">${API.escapeHtml(timePart)}</td>
                <td>${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</td>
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
            if (typeof window.voidTransactionWithAuth === 'function') {
                await window.voidTransactionWithAuth(id, async () => {
                    await window.loadRecentTwoDaysTransfers();
                });
                return;
            }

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
                await submitTransferRecord({ drug: selectedTransferDrug, qty, inputMode: '手動' });
                resetManualTransferFields();
                drugInp?.focus();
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
                return;
            }

            if (!allowCtrlBarcode && isCtrlDrugItem(found.inv_code, found.price_code)) {
                await Swal.fire(
                    '管制藥條碼未開放',
                    `此品項為管制藥（${API.escapeHtml(found.inv_code)} - ${API.escapeHtml(found.drug_name || '')}），目前為預設不可刷入狀態；若需調撥請先開啟「開放管制藥」開關。`,
                    'warning'
                );
                return;
            }

            const parsed = parseBarcodeSegments(raw);
            const parsedQty = parseInt(parsed.qtyCandidate, 10);
            const qty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;

            try {
                await submitTransferRecord({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    patientNo: parsed.patientNo,
                    prescribeNo: parsed.orderNo
                });
                e.target.value = '';
            } catch (err) {
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            }
        });
    });
})();
```[cite: 10]

---

### 2. `js/app.js`

```javascript
// js/app.js
window.realUserDB = [];
window.realDrugDB = [];
window.ctrlDrugDB = [];
window.allCtrlDrugsDB = [];
window.allCtrlBarcodesDB = [];
window.sysParamsDB = [];
window.transferUnitsDB = [];
window.currentUser = {};
window.workMode = 'personal';
window.ctrlSystemStatus = 'LOCKED_PRE';
window.keyCustodyLocked = false;

let isLoggingIn = false;
let isFetchingSystemData = false;

document.addEventListener('DOMContentLoaded', async () => {
    bindBaseUIEvents();
    await fetchSystemData();
    focusEmpIdInput();
});

function focusEmpIdInput() {
    setTimeout(() => {
        const empInput = document.getElementById('empIdInput');
        if (empInput && !empInput.disabled) {
            empInput.focus();
        }
    }, 30);
}

function resetLoginInputsAndFocus() {
    const empIdInput = document.getElementById('empIdInput');
    const pwdInput = document.getElementById('pwdInput');
    if (empIdInput) empIdInput.value = '';
    if (pwdInput) pwdInput.value = '';
    focusEmpIdInput();
}

function bindBaseUIEvents() {
    const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
    const sidebarMenu = document.getElementById('sidebarMenu');
    if (sidebarToggleBtn && sidebarMenu) {
        sidebarToggleBtn.addEventListener('click', () => {
            sidebarMenu.classList.toggle('sidebar-collapsed');
        });
    }

    const stationSelect = document.getElementById('stationSelect');
    if (stationSelect) {
        stationSelect.addEventListener('change', (e) => {
            localStorage.setItem('workStation', e.target.value);
            applyTheme(e.target.value);
            focusEmpIdInput();
        });
    }

    const modeSwitch = document.getElementById('workModeSwitch');
    if (modeSwitch) {
        modeSwitch.addEventListener('change', (e) => {
            window.workMode = e.target.checked ? 'public' : 'personal';
            document.body.classList.toggle('mode-public', e.target.checked);
            const modeLabel = document.getElementById('workModeLabel');
            if (modeLabel) {
                modeLabel.innerText = e.target.checked ? '🌍 公用機台模式' : '🔒 個人鎖定模式';
            }
            window.applyTransWorkModeChange?.();
            window.applyCtrlWorkModeChange?.();
            window.applyCtrlRetWorkModeChange?.();
            if (!document.getElementById('content-transfer')?.classList.contains('hidden')) {
                window.focusTransferInitialInput?.();
            }
        });
    }

    const empIdInput = document.getElementById('empIdInput');
    const loginForm = document.getElementById('loginForm');

    if (empIdInput) {
        empIdInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const val = empIdInput.value.trim().toUpperCase();
            if (!val) {
                focusEmpIdInput();
                return;
            }
            empIdInput.value = val;
            document.getElementById('pwdInput')?.focus();
        });
    }

    if (loginForm) {
        loginForm.addEventListener('submit', (e) => {
            e.preventDefault();
            handleLogin();
        });
    } else {
        const pwdInput = document.getElementById('pwdInput');
        if (pwdInput) {
            pwdInput.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                handleLogin();
            });
        }
        document.getElementById('loginBtn')?.addEventListener('click', handleLogin);
    }

    document.getElementById('logoutBtn')?.addEventListener('click', () => location.reload());
    document.getElementById('navWorkItemSetupTab')?.classList.add('hidden');
    document.getElementById('content-work-item-setup')?.classList.add('hidden');

    document.querySelectorAll('#mainTabs .nav-link').forEach(tab => {
        tab.addEventListener('click', async (e) => {
            e.preventDefault();
            await switchTab(e.currentTarget.dataset.tab);
        });
    });
}

function applyTheme(station) {
    const st = String(station || '');
    document.body.className = window.workMode === 'public' ? 'mode-public' : '';
    if (st.includes('門診')) document.body.classList.add('theme-opd');
    else if (st.includes('急診')) document.body.classList.add('theme-er');
    else if (st.includes('住院')) document.body.classList.add('theme-ipd');
    else if (st.includes('調配')) document.body.classList.add('theme-prep');
    else document.body.classList.add('theme-store');
}

async function fetchSystemData() {
    if (isFetchingSystemData) return;
    isFetchingSystemData = true;

    const loginBtn = document.getElementById('loginBtn');
    if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = "載入系統主檔中...";
    }

    try {
        const [users, drugs, ctrlDrugs, sysParams, units] = await Promise.all([
            API.get("getUsers"),
            API.get("getDrugs"),
            API.get("getCtrlDrugs"),
            API.get("getSysParams"),
            API.get("getTransferUnits").catch(() => [])
        ]);

        const ctrlPayload = Array.isArray(ctrlDrugs)
            ? { drugs: ctrlDrugs, allBarcodes: [] }
            : (ctrlDrugs || {});

        window.realUserDB = (Array.isArray(users) ? users : []).map(u => ({
            ...u,
            empId: u.user_id,
            isSupervisor: u.mgmt_role === '單位主管' || u.is_admin === '是',
            isSmartMgmt: (u.department || '').includes('管理') || (u.department || '').includes('藥庫')
        }));
        window.realDrugDB = Array.isArray(drugs) ? drugs : [];
        window.allCtrlDrugsDB = Array.isArray(ctrlPayload.drugs) ? ctrlPayload.drugs : [];
        window.allCtrlBarcodesDB = Array.isArray(ctrlPayload.allBarcodes) ? ctrlPayload.allBarcodes : [];
        window.ctrlDrugDB = window.allCtrlDrugsDB.filter(d => d.status === '可用' || d.status === '啟用');
        window.sysParamsDB = Array.isArray(sysParams) ? sysParams : [];
        window.transferUnitsDB = Array.isArray(units) ? units : [];

        populateStationAndTransferSelects();
    } catch (err) {
        populateStationAndTransferSelects();
        alert("系統資料載入失敗：" + (err?.message || '未知錯誤'));
    } finally {
        isFetchingSystemData = false;
        if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.innerText = "登入驗證";
        }
    }
}

window.populateStationAndTransferSelects = function() {
    const stationSelect = document.getElementById('stationSelect');
    const allUnits = Array.isArray(window.transferUnitsDB) ? window.transferUnitsDB : [];

    let pharmacyUnits = allUnits.filter(u => (u.unit_category || '').trim() === '藥學部');
    if (!pharmacyUnits.length) {
        pharmacyUnits = allUnits.filter(u => (u.unit_name || '').includes('藥局') || (u.unit_name || '').includes('急診'));
    }

    const fallbackStations = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

    if (stationSelect) {
        stationSelect.disabled = false;
        if (pharmacyUnits.length) {
            stationSelect.innerHTML = pharmacyUnits
                .map(u => `<option value="${API.escapeHtml(u.unit_name)}">${API.escapeHtml(u.unit_name)}</option>`)
                .join('');
        } else {
            stationSelect.innerHTML = fallbackStations
                .map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`)
                .join('');
        }

        const savedStation = localStorage.getItem('workStation');
        if (savedStation && Array.from(stationSelect.options).some(o => o.value === savedStation)) {
            stationSelect.value = savedStation;
        } else if (stationSelect.options.length > 0) {
            stationSelect.value = stationSelect.options[0].value;
        }
        applyTheme(stationSelect.value);
    }

    const catOrder = ['藥學部', '護理部', '其他單位'];
    const dynamicCats = Array.from(new Set(allUnits.map(u => u.unit_category).filter(Boolean)));
    const orderedCats = [
        ...catOrder.filter(c => dynamicCats.includes(c)),
        ...dynamicCats.filter(c => !catOrder.includes(c))
    ];

    const buildOptGroupHtml = (includeAll = false) => {
        let html = includeAll ? '<option value="全部">全部單位</option>' : '';
        orderedCats.forEach(cat => {
            const list = allUnits.filter(u => u.unit_category === cat);
            if (list.length > 0) {
                html += `<optgroup label="── ${API.escapeHtml(cat)} ──">`;
                list.forEach(u => {
                    html += `<option value="${API.escapeHtml(u.unit_name)}">${API.escapeHtml(u.unit_name)}</option>`;
                });
                html += `</optgroup>`;
            }
        });
        return html;
    };

    ['outDept', 'inDept'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = buildOptGroupHtml(false);
    });
    ['transHistOutDept', 'transHistInDept'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = buildOptGroupHtml(true);
    });

    window.applyTransferDefaultDepts?.();
};

window.syncCtrlWorkLockUI = function(
    overlayIds = ['ctrlSystemLockOverlay1', 'ctrlSystemLockOverlay2'],
    messageIds = ['ctrlLockMessage1', 'ctrlLockMessage2']
) {
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    const isExemptStation = station === '急診藥局' || station === '調配藥局';

    if (isExemptStation) {
        window.keyCustodyLocked = false;
        overlayIds.forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.classList.add('hidden');
        });
        return true;
    }

    const isKeyLocked = typeof window.evaluateKeyLockForStation === 'function'
        ? window.evaluateKeyLockForStation(station)
        : false;

    const status = window.ctrlSystemStatus || 'LOCKED_PRE';
    const isLocked = isKeyLocked || (status !== 'OPEN');

    let message = '⚠️ 目前尚未完成「開門班」交接確認，請先完成交接後再作業。';
    if (isKeyLocked) {
        message = '🔒 已完成保管鑰匙交接：調劑作業已鎖定／退藥作業已鎖定，需完成開門班作業才可啟用。';
    } else if (status === 'LOCKED_POST') {
        message = '⛔ 最新一筆交接為「關門班」，需先完成「開門班」交接確認始可作業。';
    }

    overlayIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', !isLocked);
    });

    messageIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.innerText = message;
    });

    return !isLocked;
};

window.ensureCtrlOperationUnlocked = async function(actionLabel = '管制藥作業') {
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    if (station === '急診藥局' || station === '調配藥局') {
        return true;
    }

    const isUnlocked = window.syncCtrlWorkLockUI();
    if (isUnlocked) return true;

    const isKeyLocked = typeof window.evaluateKeyLockForStation === 'function'
        ? window.evaluateKeyLockForStation(station)
        : false;

    const msg = isKeyLocked
        ? '目前已完成保管鑰匙交接（調劑作業已鎖定／退藥作業已鎖定），需完成開門班作業才能執行' + actionLabel + '。'
        : (window.ctrlSystemStatus === 'LOCKED_POST'
            ? '目前最新一筆交接為「關門班」，需先完成「開門班」交接確認才能執行' + actionLabel + '。'
            : '目前尚未完成「開門班」交接確認，請先完成交接才能執行' + actionLabel + '。');

    if (typeof Swal !== 'undefined') {
        await Swal.fire('作業已鎖定', msg, 'warning');
    } else {
        alert(msg);
    }
    return false;
};

async function handleLogin() {
    if (isLoggingIn) return;

    const empIdEl = document.getElementById('empIdInput');
    const pwdEl = document.getElementById('pwdInput');
    const loginBtn = document.getElementById('loginBtn');

    const empId = (empIdEl?.value || "").trim().toUpperCase();
    const password = (pwdEl?.value || "").trim();
    const station = document.getElementById('stationSelect')?.value || "門診藥局";

    if (!empId || !password) {
        alert("請輸入員工編號與密碼");
        resetLoginInputsAndFocus();
        return;
    }

    isLoggingIn = true;
    if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = "驗證中...";
    }

    try {
        const res = await API.post("login", { userId: empId, password });
        const user = res.user;
        localStorage.setItem('workStation', station);

        const isAdmin = user.is_admin === '是';
        const isDrugMgmtStation = station === '藥品管理組';
        const isDrugMgmt = isDrugMgmtStation || (user.department || '').includes('藥品管理組');
        const isSpecial = (user.mgmt_role === '單位主管' || isAdmin);
        const canManageSap = isAdmin || isDrugMgmtStation;

        window.currentUser = {
            empId: user.user_id,
            name: user.name,
            dept: user.department || "藥學部",
            station,
            isSpecial,
            isAdmin,
            isDrugMgmt,
            canManageSap
        };

        document.getElementById('userNameDisplay').innerText = window.currentUser.name;
        document.getElementById('userDeptDisplay').innerText = window.currentUser.dept;
        document.getElementById('userRoleBadge').innerText = isSpecial ? "管理員" : "藥師";
        document.getElementById('userStationBadge').innerText = `📍 ${station}`;

        const hideForStoreOnly = isDrugMgmtStation && !isAdmin;
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-drug"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-return"]')?.classList.toggle('hidden', hideForStoreOnly);

        document.getElementById('navKeyHandoverTab')?.classList.toggle('hidden', station !== '急診藥局');
        document.querySelector('#mainTabs .nav-link[data-tab="sap-summary"]')?.classList.toggle('hidden', !canManageSap);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-store-transfer"]')?.classList.toggle('hidden', !canManageSap);
        document.getElementById('navCtrlListSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navUnitSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navWorkItemSetupTab')?.classList.toggle('hidden', !isAdmin);

        document.getElementById('headerUserInfo').classList.remove('hidden');
        document.getElementById('loginSection').classList.add('hidden');
        document.getElementById('sidebarToggleBtn')?.classList.remove('hidden');

        window.initOperatorAndDept?.();
        window.initTransferModule?.();
        await window.initCtrlHandoverSection?.();
        window.syncHandoverShiftOptionsForStation?.();
        window.initCtrlDrugSection?.();
        window.initCtrlReturnSection?.();
        window.initCtrlKeyHandoverSection?.();
        window.initExtraModules?.();
        window.refreshCtrlWorkItems?.();

        const wrapper = document.querySelector('.wrapper-container');
        if (wrapper) {
            wrapper.className = 'm-0 p-0 w-100';
            wrapper.style.maxWidth = '100%';
        }

        document.getElementById('mainSection').classList.remove('hidden');
        await switchTab('transfer');
    } catch (err) {
        alert("❌ 登入失敗：" + (err?.message || '驗證失敗'));
        resetLoginInputsAndFocus();
    } finally {
        isLoggingIn = false;
        if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.innerText = "登入驗證";
        }
    }
}

window.switchTab = async function(tabName) {
    let targetTab = String(tabName || 'transfer').trim() || 'transfer';
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    const isAdmin = Boolean(window.currentUser?.isAdmin);
    const isDrugMgmtStation = station === '藥品管理組';
    const canManageSap = isAdmin || isDrugMgmtStation;

    if (isDrugMgmtStation && !isAdmin && ['ctrl-handover-history', 'ctrl-handover', 'ctrl-drug', 'ctrl-return', 'ctrl-history'].includes(targetTab)) {
        targetTab = 'transfer';
    }
    if (targetTab === 'ctrl-key-handover' && station !== '急診藥局') {
        targetTab = 'transfer';
    }
    if ((targetTab === 'sap-summary' || targetTab === 'ctrl-store-transfer') && !canManageSap) {
        targetTab = 'transfer';
    }
    if ((targetTab === 'ctrl-list-setup' || targetTab === 'unit-setup' || targetTab === 'work-item-setup') && !isAdmin) {
        targetTab = 'transfer';
    }

    document.querySelectorAll('#mainTabs .nav-link').forEach(t => t.classList.remove('active'));
    const activeLinkTab = targetTab === 'ctrl-handover' ? 'ctrl-handover-history' : targetTab;
    document.querySelector(`#mainTabs .nav-link[data-tab="${activeLinkTab}"]`)?.classList.add('active');

    document.querySelectorAll('.content-area > div[id^="content-"]').forEach(div => div.classList.add('hidden'));
    document.getElementById(`content-${targetTab}`)?.classList.remove('hidden');

    if (targetTab !== 'transfer') {
        window.resetTransferCtrlBarcodeLock?.();
    }

    if (targetTab === 'transfer') {
        window.focusTransferInitialInput?.();
    }

    if (targetTab === 'ctrl-drug' || targetTab === 'ctrl-return') {
        window.syncCtrlWorkLockUI?.();
        if (targetTab === 'ctrl-drug') {
            await window.loadTodayCtrlList?.();
        } else if (targetTab === 'ctrl-return') {
            await window.loadTodayCtrlRetList?.();
        }
    }

    if (targetTab === 'ctrl-handover-history') {
        window.syncHandoverShiftOptionsForStation?.();
        await window.fetchHandoverHistoryFromDB?.();
    }

    if (targetTab === 'ctrl-handover') {
        window.syncHandoverShiftOptionsForStation?.();
        await window.fetchHandoverHistoryFromDB?.();
        await window.refreshHandoverReviewBanner?.();
    }

    if (targetTab === 'ctrl-key-handover') {
        await window.initCtrlKeyHandoverSection?.();
    }

    if (targetTab === 'ctrl-history') {
        await window.fetchCtrlHistoryFromDB?.();
    }

    if (targetTab === 'ctrl-print-report') {
        await window.initCtrlPrintReportView?.();
    }

    if (targetTab === 'work-item-setup') {
        await window.refreshCtrlWorkItems?.();
    }

    if (targetTab === 'sap-summary') {
        await window.initSapSummaryView?.();
    }

    if (targetTab === 'ctrl-store-transfer') {
        await window.initCtrlStoreTransferView?.();
    }

    if (targetTab === 'export-summary') {
        await window.initExportSummaryView?.();
    }

    if (targetTab === 'ctrl-query-only') {
        await window.fetchCtrlQueryOnlyFromDB?.();
    }

    if (targetTab === 'storage-lookup') {
        await window.initStorageLookupView?.();
    }
};
