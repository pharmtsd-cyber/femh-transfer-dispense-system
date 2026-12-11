// js/ctrl_drug.js
(function () {
    let ctrlRowsCache = [];
    let selectedCtrlDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedCtrlOperator = null;
    let selectedCtrlDrug = null;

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
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(voidDt)}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`;
        }

        if (isEnteredSapRecord(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const sapReason = String(r.sap_reason || '').trim();
            return `
                <div class="small text-muted fw-bold">已入SAP，不可作廢</div>
                <div class="mt-1"><span class="badge bg-success">${API.escapeHtml(sapSt)}</span></div>
                ${sapReason ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">備註：${API.escapeHtml(sapReason)}</div>` : ''}
            `;
        }

        return `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="${voidFnName}(${r.id})">作廢</button>`;
    }

    function formatWorkItemCell(r) {
        if (isTransferRecord(r)) {
            const outD = r.out_dept || '-';
            const inD = r.in_dept || '-';
            return `<span class="badge bg-primary">調撥</span><div class="small text-muted mt-1">${API.escapeHtml(outD)} → ${API.escapeHtml(inD)}</div>`;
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

    let defaultCtrlActionType = '';

    function ensureCtrlWorkItemAlertEl() {
        const sel = document.getElementById('ctrlActionType');
        if (!sel) return null;
        let alertEl = document.getElementById('ctrlWorkItemMismatchAlert');
        if (!alertEl) {
            alertEl = document.createElement('div');
            alertEl.id = 'ctrlWorkItemMismatchAlert';
            alertEl.className = 'small text-danger fw-bold mt-1 hidden';
            sel.parentElement?.appendChild(alertEl);
        }
        return alertEl;
    }

    function checkCtrlWorkItemAlert() {
        const sel = document.getElementById('ctrlActionType');
        const alertEl = ensureCtrlWorkItemAlertEl();
        if (!sel || !alertEl) return;

        const cur = (sel.value || '').trim();
        if (defaultCtrlActionType && cur && cur !== defaultCtrlActionType) {
            alertEl.textContent = `⚠️ 目前選擇「${cur}」，與預設工作項目「${defaultCtrlActionType}」不符`;
            alertEl.classList.remove('hidden');
        } else {
            alertEl.textContent = '';
            alertEl.classList.add('hidden');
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
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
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
            renderCtrlDispenseTable();
        } catch (err) {
            console.warn('載入管藥調劑紀錄失敗:', err);
        }
    };

    window.voidCtrlDispenseRecord = async function (id) {
        const target = ctrlRowsCache.find(r => Number(r.id) === Number(id));
        if (target && isEnteredSapRecord(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已入 SAP，不可作廢', 'warning');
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

        try {
            await API.post('updateTransactionStatus', {
                id,
                mode: 'void',
                reason: (ask.value || '').trim() || '輸入錯誤',
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            await window.loadTodayCtrlList();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        }
    };

    async function submitCtrlDispense({ drug, qty, inputMode, rawBarcode = '', prescribeDate = '', patientNo = '', prescribeNo = '' }) {
        const unlocked = await window.ensureCtrlOperationUnlocked?.('1-3級管藥調劑');
        if (unlocked === false) return;

        const station = getCurrentStation();
        const actionType = document.getElementById('ctrlActionType')?.value || '線上調劑';
        const remark = (document.getElementById('ctrlRemarkInput')?.value || '').trim();
        const absQty = Math.abs(parseInt(qty, 10));

        if (!selectedCtrlOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            return;
        }
        if (!drug?.inv_code || isNaN(absQty) || absQty <= 0) {
            await Swal.fire('資料不完整', '請選擇管制藥並輸入大於 0 的調劑數量', 'warning');
            return;
        }

        await API.post('createTransaction', {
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
            prescribe_date: prescribeDate || getTaipeiDateStr(0),
            patient_no: patientNo || '',
            prescribe_no: prescribeNo || '',
            operator_id: selectedCtrlOperator.empId,
            operator_name: selectedCtrlOperator.name,
            remark
        });
        
        checkCtrlWorkItemAlert();
        await window.loadTodayCtrlList();
    }

    window.initCtrlDrugSection = function () {
        const station = getCurrentStation();
        const stBadge = document.getElementById('ctrlStationDisplay');
        if (stBadge && station) stBadge.textContent = station;
        syncDefaultCtrlOperator();
        populateCtrlWorkItems(true);
        window.loadTodayCtrlList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlActionType')?.addEventListener('change', checkCtrlWorkItemAlert);
        document.getElementById('ctrlFilterInput')?.addEventListener('input', renderCtrlDispenseTable);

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
            document.getElementById('ctrlBarcodeSection')?.classList.remove('hidden');
            document.getElementById('ctrlManualSection')?.classList.add('hidden');
        });

        document.getElementById('ctrlModeManual')?.addEventListener('change', () => {
            document.getElementById('ctrlBarcodeSection')?.classList.add('hidden');
            document.getElementById('ctrlManualSection')?.classList.remove('hidden');
            const pDateEl = document.getElementById('ctrlManualPrescribeDate');
            if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
        });

        document.getElementById('ctrlResetOperatorBtn')?.addEventListener('click', () => {
            selectedCtrlOperator = null;
            const inp = document.getElementById('ctrlOperatorSearchInput');
            const disp = document.getElementById('ctrlOperatorDisplay');
            if (inp) inp.value = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('ctrlOperatorSearchInput');
        const opList = document.getElementById('ctrl-operator-autocomplete-list');
        opInp?.addEventListener('input', () => {
            const q = opInp.value.trim().toUpperCase();
            if (!opList) return;
            opList.innerHTML = '';
            if (!q) return;
            (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) || (u.name || '').toUpperCase().includes(q)
            ).slice(0, 12).forEach(u => {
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
                });
                opList.appendChild(div);
            });
        });

        // 1-3級管藥調劑：僅搜尋可用管制藥品項
        const drugInp = document.getElementById('ctrlDrugSearchInput');
        const drugList = document.getElementById('ctrl-autocomplete-list');
        drugInp?.addEventListener('input', () => {
            const q = drugInp.value.trim().toUpperCase();
            if (!drugList) return;
            drugList.innerHTML = '';
            if (!q) return;
            getActiveCtrlDrugsOnly().filter(d =>
                (d.price_code || '').toUpperCase().includes(q) ||
                (d.inv_code || '').toUpperCase().includes(q) ||
                (d.drug_name || '').toUpperCase().includes(q)
            ).slice(0, 15).forEach(d => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong>｜${API.escapeHtml(d.drug_name)}`;
                div.addEventListener('click', () => {
                    selectedCtrlDrug = d;
                    drugInp.value = `${d.inv_code} - ${d.drug_name}`;
                    drugList.innerHTML = '';
                    const sel = document.getElementById('ctrlManualSelectedDrug');
                    if (sel) sel.textContent = `${d.inv_code} - ${d.drug_name}`;
                    const pDateEl = document.getElementById('ctrlManualPrescribeDate');
                    if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
                    document.getElementById('ctrlManualQtySection')?.classList.remove('hidden');
                    document.getElementById('ctrlManualPatientNo')?.focus();
                });
                drugList.appendChild(div);
            });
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
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findActiveCtrlDrugByCodeOrBarcode(raw);
            if (!found) {
                const msg = isInAllMasterNonCtrl(raw)
                    ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥調劑僅限管制藥品項。`
                    : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                await Swal.fire('非管制藥或查無品項', msg, 'warning');
                return;
            }

            const parts = raw.split(';').map(p => p.trim()).filter(Boolean);
            const patientNo = parts[0] || '';
            const prescribeNo = parts[2] || '';
            const parsedQty = parseInt(parts[3] || '', 10);
            const qty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;

            try {
                await submitCtrlDispense({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    patientNo,
                    prescribeNo
                });
                e.target.value = '';
            } catch (err) {
                await Swal.fire('調劑失敗', err.message || '寫入失敗', 'error');
            }
        });

        document.getElementById('ctrlManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const qty = parseInt(e.target.value, 10);
            if (!selectedCtrlDrug || isNaN(qty) || qty <= 0) return;
            try {
                await submitCtrlDispense({
                    drug: selectedCtrlDrug,
                    qty,
                    inputMode: '手動',
                    prescribeDate: document.getElementById('ctrlManualPrescribeDate')?.value || getTaipeiDateStr(0),
                    patientNo: (document.getElementById('ctrlManualPatientNo')?.value || '').trim(),
                    prescribeNo: (document.getElementById('ctrlManualPrescribeNo')?.value || '').trim()
                });
                e.target.value = '';
                selectedCtrlDrug = null;
                if (drugInp) drugInp.value = '';
                if (document.getElementById('ctrlManualPatientNo')) document.getElementById('ctrlManualPatientNo').value = '';
                if (document.getElementById('ctrlManualPrescribeNo')) document.getElementById('ctrlManualPrescribeNo').value = '';
                document.getElementById('ctrlManualQtySection')?.classList.add('hidden');
                drugInp?.focus();
            } catch (err) {
                await Swal.fire('調劑失敗', err.message || '寫入失敗', 'error');
            }
        });
    });
})();
