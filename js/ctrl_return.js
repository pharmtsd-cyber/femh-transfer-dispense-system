// js/ctrl_return.js
(function () {
    let ctrlRetRowsCache = [];
    let selectedRetDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedRetOperator = null;
    let selectedRetDrug = null;
    let parsedRetBarcodeData = null;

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
        return API.escapeHtml(r.action_type || '退藥');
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
            renderCtrlReturnTable();
        } catch (err) {
            console.warn('載入管藥退藥紀錄失敗:', err);
        }
    };

    window.voidCtrlReturnRecord = async function (id) {
        const target = ctrlRetRowsCache.find(r => Number(r.id) === Number(id));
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
            await window.loadTodayCtrlRetList();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        }
    };

    async function submitCtrlReturn({ drug, qty, inputMode, rawBarcode = '', prescribeDate = '', patientNo = '', prescribeNo = '', returnNo = '' }) {
        const unlocked = await window.ensureCtrlOperationUnlocked?.('1-3級管藥退藥');
        if (unlocked === false) return;

        const station = getCurrentStation();
        const actionType = document.getElementById('ctrlRetActionType')?.value || '線上退藥';
        const remark = (document.getElementById('ctrlRetRemarkInput')?.value || '').trim();
        const absQty = Math.abs(parseInt(qty, 10));

        if (!selectedRetOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            return;
        }
        if (!drug?.inv_code || isNaN(absQty) || absQty <= 0) {
            await Swal.fire('資料不完整', '請選擇管制藥並輸入大於 0 的退藥數量', 'warning');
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

        await window.loadTodayCtrlRetList();
    }

    function resetRetBarcodeConfirm() {
        parsedRetBarcodeData = null;
        document.getElementById('ctrlRetBarcodeConfirmSection')?.classList.add('hidden');
        const qtyEl = document.getElementById('ctrlRetBarcodeQty');
        const retNoEl = document.getElementById('ctrlRetBarcodeReturnNo');
        if (qtyEl) qtyEl.value = '';
        if (retNoEl) retNoEl.value = '';
    }

    window.initCtrlReturnSection = function () {
        const station = getCurrentStation();
        const stBadge = document.getElementById('ctrlRetStationDisplay');
        if (stBadge && station) stBadge.textContent = station;
        syncDefaultRetOperator();
        populateCtrlRetWorkItems();
        window.loadTodayCtrlRetList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlRetFilterInput')?.addEventListener('input', renderCtrlReturnTable);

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
            barInp?.focus();
        });

        document.getElementById('ctrlRetResetOperatorBtn')?.addEventListener('click', () => {
            selectedRetOperator = null;
            const inp = document.getElementById('ctrlRetOperatorSearchInput');
            const disp = document.getElementById('ctrlRetOperatorDisplay');
            if (inp) inp.value = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('ctrlRetOperatorSearchInput');
        const opList = document.getElementById('ctrl-ret-operator-autocomplete-list');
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
                    selectedRetOperator = { empId: u.user_id, name: u.name };
                    opInp.value = `${u.name} (${u.user_id})`;
                    const disp = document.getElementById('ctrlRetOperatorDisplay');
                    if (disp) disp.textContent = `已選藥師：${u.name} (${u.user_id})`;
                    opList.innerHTML = '';
                });
                opList.appendChild(div);
            });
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
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findActiveCtrlDrugByCodeOrBarcode(raw);
            if (!found) {
                const msg = isInAllMasterNonCtrl(raw)
                    ? `此品項非管制藥（「${API.escapeHtml(raw)}」），1-3 級管藥退藥僅限管制藥品項。`
                    : `找不到管制藥條碼或代碼「${API.escapeHtml(raw)}」`;
                await Swal.fire('非管制藥或查無品項', msg, 'warning');
                return;
            }

            const parts = raw.split(';').map(p => p.trim()).filter(Boolean);
            const patientNo = parts[0] || '';
            const prescribeNo = parts[2] || '';
            const parsedQty = parseInt(parts[3] || '', 10);
            const defaultQty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;

            parsedRetBarcodeData = {
                drug: found,
                rawBarcode: raw,
                patientNo,
                prescribeNo,
                prescribeDate: getTaipeiDateStr(0)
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
            qtyInp?.focus();
            qtyInp?.select?.();
        });

        document.getElementById('ctrlRetBarcodeQty')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (!parsedRetBarcodeData?.drug) return;
            const qty = parseInt(e.target.value, 10);
            if (isNaN(qty) || qty <= 0) return;

            try {
                await submitCtrlReturn({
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
                if (barInp) barInp.value = '';
                barInp?.focus();
            } catch (err) {
                await Swal.fire('退藥失敗', err.message || '寫入失敗', 'error');
            }
        });

        // 1-3級管藥退藥：僅搜尋可用管制藥品項
        const drugInp = document.getElementById('ctrlRetDrugSearchInput');
        const drugList = document.getElementById('ctrl-ret-autocomplete-list');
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
                    selectedRetDrug = d;
                    drugInp.value = `${d.inv_code} - ${d.drug_name}`;
                    drugList.innerHTML = '';
                    const sel = document.getElementById('ctrlRetManualSelectedDrug');
                    if (sel) sel.textContent = `${d.inv_code} - ${d.drug_name}`;
                    const pDateEl = document.getElementById('ctrlRetManualPrescribeDate');
                    if (pDateEl && !pDateEl.value) pDateEl.value = getTaipeiDateStr(0);
                    document.getElementById('ctrlRetManualQtySection')?.classList.remove('hidden');
                    document.getElementById('ctrlRetManualPatientNo')?.focus();
                });
                drugList.appendChild(div);
            });
        });

        document.getElementById('ctrlRetManualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const qty = parseInt(e.target.value, 10);
            if (!selectedRetDrug || isNaN(qty) || qty <= 0) return;
            try {
                await submitCtrlReturn({
                    drug: selectedRetDrug,
                    qty,
                    inputMode: '手動',
                    prescribeDate: document.getElementById('ctrlRetManualPrescribeDate')?.value || getTaipeiDateStr(0),
                    patientNo: (document.getElementById('ctrlRetManualPatientNo')?.value || '').trim(),
                    prescribeNo: (document.getElementById('ctrlRetManualPrescribeNo')?.value || '').trim(),
                    returnNo: (document.getElementById('ctrlRetManualReturnNo')?.value || '').trim()
                });
                e.target.value = '';
                selectedRetDrug = null;
                if (drugInp) drugInp.value = '';
                ['ctrlRetManualPatientNo', 'ctrlRetManualPrescribeNo', 'ctrlRetManualReturnNo'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.value = '';
                });
                document.getElementById('ctrlRetManualQtySection')?.classList.add('hidden');
                drugInp?.focus();
            } catch (err) {
                await Swal.fire('退藥失敗', err.message || '寫入失敗', 'error');
            }
        });
    });
})();
