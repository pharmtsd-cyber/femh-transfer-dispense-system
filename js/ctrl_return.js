// js/ctrl_return.js
let tempRetBarcodeData = null;
let tempRetManualDrug = null;
let ctrlRetOpActiveIdx = -1;
let ctrlRetDrugActiveIdx = -1;
let ctrlRetSelectedDay = 'today'; // 'today' | 'yesterday'

function getRetTodayDateString() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().split('T')[0];
}

function getRetTaipeiDateStr(offsetDays = 0) {
    const d = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
    return d.toISOString().split('T')[0];
}

function normalizeRetTaipeiDt(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) {
            return new Date(d.getTime() + 8 * 3600 * 1000)
                .toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        }
    }
    const m = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    if (m) return `${m[1]} ${m[2]}`;
    return str.substring(0, 19);
}

function getRetLatestCompletedHandoverTimeStr() {
    const list = Array.isArray(window.handoverList) ? window.handoverList : [];
    const doneTimes = list
        .filter(h => h && String(h.check_status || '').trim() === '已完成')
        .map(h => normalizeRetTaipeiDt(h.locked_end || h.completed_at || h.created_at || ''))
        .filter(Boolean)
        .sort((a, b) => b.localeCompare(a));
    return doneTimes[0] || '';
}

function canVoidRetRecord(r) {
    if (!r) return false;
    if (typeof window.canVoidTransactionRow === 'function') {
        return window.canVoidTransactionRow(r);
    }
    return r.record_status !== '已作廢' && String(r.sap_status || '').trim() === '';
}

function renderRetActionCell(r, handlerJs) {
    if (typeof window.renderVoidOrDetailActionBtn === 'function') {
        return window.renderVoidOrDetailActionBtn(r, handlerJs, 'btn-outline-warning text-dark');
    }
    if (r && r.record_status === '已作廢') {
        return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(normalizeRetTaipeiDt(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`;
    }
    if (canVoidRetRecord(r)) {
        return `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-2" onclick="${handlerJs}">作廢</button>`;
    }
    if (r && r.sap_status) {
        return `<span class="badge bg-info text-dark">${API.escapeHtml(r.sap_status)}</span>`;
    }
    return '-';
}

function resetCtrlRetForms() {
    tempRetBarcodeData = null;
    tempRetManualDrug = null;
    ctrlRetDrugActiveIdx = -1;

    const retBarInput = document.getElementById('ctrlRetBarcodeInput');
    const retBarSec = document.getElementById('ctrlRetBarcodeConfirmSection');
    const retBarNo = document.getElementById('ctrlRetBarcodeReturnNo');
    const retBarQty = document.getElementById('ctrlRetBarcodeQty');

    const searchInput = document.getElementById('ctrlRetDrugSearchInput');
    const list = document.getElementById('ctrl-ret-autocomplete-list');
    const qtySection = document.getElementById('ctrlRetManualQtySection');
    const dateInput = document.getElementById('ctrlRetManualPrescribeDate');
    const patInput = document.getElementById('ctrlRetManualPatientNo');
    const presInput = document.getElementById('ctrlRetManualPrescribeNo');
    const retNoInput = document.getElementById('ctrlRetManualReturnNo');
    const qtyInput = document.getElementById('ctrlRetManualQtyInput');
    const remarkInput = document.getElementById('ctrlRetRemarkInput');

    if (retBarInput) retBarInput.value = '';
    if (retBarSec) retBarSec.classList.add('hidden');
    if (retBarNo) retBarNo.value = '';
    if (retBarQty) retBarQty.value = '';

    if (searchInput) searchInput.value = '';
    if (list) list.innerHTML = '';
    if (qtySection) qtySection.classList.add('hidden');
    if (dateInput) {
        dateInput.value = getRetTodayDateString();
        dateInput.dataset.userEdited = '0';
    }
    if (patInput) patInput.value = '';
    if (presInput) presInput.value = '';
    if (retNoInput) retNoInput.value = '';
    if (qtyInput) qtyInput.value = '';
    if (remarkInput) remarkInput.value = '';
}

function handleCtrlRetBarcodeReturnNoKeydown(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qtyInput = document.getElementById('ctrlRetBarcodeQty');
    if (qtyInput) {
        qtyInput.focus();
        qtyInput.select();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ctrlRetModeBarcode')?.addEventListener('change', toggleCtrlRetMode);
    document.getElementById('ctrlRetModeManual')?.addEventListener('change', toggleCtrlRetMode);
    document.getElementById('ctrlRetBarcodeInput')?.addEventListener('keypress', handleCtrlRetBarcode);
    document.getElementById('ctrlRetBarcodeReturnNo')?.addEventListener('keydown', handleCtrlRetBarcodeReturnNoKeydown);
    document.getElementById('ctrlRetBarcodeQty')?.addEventListener('keypress', handleCtrlRetBarcodeQty);
    document.getElementById('ctrlRetCancelBarcodeBtn')?.addEventListener('click', () => {
        tempRetBarcodeData = null;
        document.getElementById('ctrlRetBarcodeConfirmSection').classList.add('hidden');
        document.getElementById('ctrlRetBarcodeInput')?.focus();
    });
    document.getElementById('ctrlRetDrugSearchInput')?.addEventListener('input', handleCtrlRetFuzzy);
    document.getElementById('ctrlRetDrugSearchInput')?.addEventListener('keydown', handleCtrlRetFuzzyKeydown);
    document.getElementById('ctrlRetManualQtyInput')?.addEventListener('keypress', handleCtrlRetManualQty);
    document.getElementById('ctrlRetOperatorSearchInput')?.addEventListener('input', handleCtrlRetOpSearch);
    document.getElementById('ctrlRetOperatorSearchInput')?.addEventListener('keydown', handleCtrlRetOpKeydown);
    document.getElementById('ctrlRetResetOperatorBtn')?.addEventListener('click', () => {
        if (window.currentUser) setCtrlRetOp(window.currentUser.empId, window.currentUser.name);
        window.applyCtrlCursorFlow?.('return');
    });

    const dateEl = document.getElementById('ctrlRetManualPrescribeDate');
    if (dateEl) {
        dateEl.value = getRetTodayDateString();
        dateEl.addEventListener('change', () => {
            dateEl.dataset.userEdited = '1';
            setTimeout(() => document.getElementById('ctrlRetManualPatientNo')?.focus(), 40);
        });
    }

    bindCtrlRetListControls();
});

window.initCtrlReturnSection = async function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlRetStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    window.refreshCtrlWorkItems?.();
    resetCtrlRetForms();
    setCtrlRetOp(window.currentUser.empId, window.currentUser.name);

    if (!Array.isArray(window.handoverList) || window.handoverList.length === 0) {
        try {
            window.handoverList = await API.get("getHandovers", { station: window.currentUser.station });
        } catch (_) {}
    }
    await window.loadTodayCtrlRetList?.();
};

function setCtrlRetOp(id, name) {
    window.ctrlRetCurrentOperator = { empId: id, name };
    document.getElementById('ctrlRetOperatorDisplay').innerText = id ? `${name} (${id})` : '未指定';
}

function pickCtrlRetOpUser(u, inputEl, listEl) {
    if (!u) return;
    setCtrlRetOp(u.empId, u.name);
    if (listEl) listEl.innerHTML = '';
    if (inputEl) inputEl.value = `${u.name} (${u.empId})`;
    ctrlRetOpActiveIdx = -1;
    window.notifyCtrlOperatorSelected?.('return');
}

function highlightCtrlRetOpItems(list) {
    const items = Array.from(list.querySelectorAll('.ctrl-ret-op-item'));
    items.forEach((el, idx) => {
        const active = idx === ctrlRetOpActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#ffedd5' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function handleCtrlRetOpSearch(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-ret-operator-autocomplete-list');
    list.innerHTML = '';
    ctrlRetOpActiveIdx = -1;
    if (!val) return;

    const matches = (window.realUserDB || [])
        .filter(u => (u.empId || '').toUpperCase().includes(val) || (u.name || '').toUpperCase().includes(val))
        .slice(0, 10);

    matches.forEach((u, idx) => {
        const div = document.createElement('div');
        div.className = 'ctrl-ret-op-item p-2 border-bottom';
        div.style.cursor = 'pointer';
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> - ${API.escapeHtml(u.name)}`;
        div.addEventListener('click', () => pickCtrlRetOpUser(u, e.target, list));
        div.addEventListener('mouseenter', () => {
            ctrlRetOpActiveIdx = idx;
            highlightCtrlRetOpItems(list);
        });
        list.appendChild(div);
    });

    if (matches.length > 0) {
        ctrlRetOpActiveIdx = 0;
        highlightCtrlRetOpItems(list);
    }
}

function handleCtrlRetOpKeydown(e) {
    const list = document.getElementById('ctrl-ret-operator-autocomplete-list');
    const items = list ? Array.from(list.querySelectorAll('.ctrl-ret-op-item')) : [];

    if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        ctrlRetOpActiveIdx = ctrlRetOpActiveIdx < 0 ? 0 : (ctrlRetOpActiveIdx + 1) % items.length;
        highlightCtrlRetOpItems(list);
    } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        ctrlRetOpActiveIdx = ctrlRetOpActiveIdx <= 0 ? items.length - 1 : ctrlRetOpActiveIdx - 1;
        highlightCtrlRetOpItems(list);
    } else if (e.key === 'Enter') {
        e.preventDefault();
        if (items.length) {
            const targetIdx = ctrlRetOpActiveIdx >= 0 ? ctrlRetOpActiveIdx : 0;
            items[targetIdx]?.click();
        } else if (window.ctrlRetCurrentOperator?.empId) {
            window.notifyCtrlOperatorSelected?.('return');
        }
    }
}

function toggleCtrlRetMode() {
    const isBarcode = document.getElementById('ctrlRetModeBarcode').checked;
    document.getElementById('ctrlRetBarcodeSection').classList.toggle('hidden', !isBarcode);
    document.getElementById('ctrlRetManualSection').classList.toggle('hidden', isBarcode);
    document.getElementById('ctrlRetManualQtySection').classList.add('hidden');
    if (!isBarcode) {
        const dateEl = document.getElementById('ctrlRetManualPrescribeDate');
        if (dateEl && !dateEl.value) dateEl.value = getRetTodayDateString();
    }
}

window.applyCtrlRetWorkModeChange = function() {
    if (window.workMode === 'public') setCtrlRetOp('', '');
    else if (window.currentUser) setCtrlRetOp(window.currentUser.empId, window.currentUser.name);
    window.applyCtrlCursorFlow?.('return');
};

function handleCtrlRetBarcode(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = this.value.trim();
    this.value = '';
    if (!raw) return;
    const parts = raw.split(';');
    if (parts.length < 4) { alert("❌ 管藥條碼格式錯誤"); return; }

    const priceCode = parts[1].toUpperCase();
    const drug = window.ctrlDrugDB.find(d => d.price_code.toUpperCase() === priceCode);
    if (!drug) { alert(`❌ 批價代碼 ${priceCode} 非啟用中之管制藥！`); return; }

    let parsedDate = "";
    if (parts.length >= 5 && parts[4].length >= 9) {
        const dStr = parts[4].substring(1, 9);
        if (!isNaN(dStr)) parsedDate = `${dStr.substring(0,4)}-${dStr.substring(4,6)}-${dStr.substring(6,8)}`;
    }

    const prescribeNo = (parts[2] || '').trim();
    const defaultQty = Math.abs(parseInt(parts[3], 10) || 1);
    tempRetBarcodeData = {
        mode: '條碼', raw, patientNo: parts[0], prescribeNo, prescribeDate: parsedDate,
        price_code: drug.price_code, inv_code: drug.inv_code, drug_name: drug.drug_name
    };
    document.getElementById('ctrlRetParsedDrug').innerText = `${drug.inv_code} - ${drug.drug_name}`;
    document.getElementById('ctrlRetParsedPatient').innerText = parts[0];
    document.getElementById('ctrlRetParsedPrescribe').innerText = prescribeNo;
    document.getElementById('ctrlRetParsedDate').innerText = parsedDate;

    const returnNoInput = document.getElementById('ctrlRetBarcodeReturnNo');
    const qtyInput = document.getElementById('ctrlRetBarcodeQty');
    if (returnNoInput) returnNoInput.value = prescribeNo;
    if (qtyInput) qtyInput.value = defaultQty;

    document.getElementById('ctrlRetBarcodeConfirmSection').classList.remove('hidden');
    setTimeout(() => {
        if (returnNoInput) {
            returnNoInput.focus();
            returnNoInput.select();
        } else if (qtyInput) {
            qtyInput.focus();
            qtyInput.select();
        }
    }, 40);
}

async function handleCtrlRetBarcodeQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempRetBarcodeData || isNaN(qty) || qty <= 0) { alert("請輸入正確退藥數量"); return; }
    await submitCtrlRetTx({
        ...tempRetBarcodeData,
        returnNo: document.getElementById('ctrlRetBarcodeReturnNo').value.trim(),
        quantity: Math.abs(qty)
    });
    resetCtrlRetForms();
}

function selectCtrlRetManualDrug(d, inputEl, listEl) {
    if (!d) return;
    tempRetManualDrug = d;
    ctrlRetDrugActiveIdx = -1;
    if (listEl) listEl.innerHTML = '';
    if (inputEl) inputEl.value = `${d.inv_code} - ${d.drug_name}`;

    const dateEl = document.getElementById('ctrlRetManualPrescribeDate');
    if (dateEl && !dateEl.value) {
        dateEl.value = getRetTodayDateString();
    }

    document.getElementById('ctrlRetManualSelectedDrug').innerText = `${d.inv_code} - ${d.drug_name}`;
    document.getElementById('ctrlRetManualQtySection').classList.remove('hidden');
    setTimeout(() => document.getElementById('ctrlRetManualPatientNo')?.focus(), 40);
}

function highlightCtrlRetDrugItems(list) {
    const items = Array.from(list.querySelectorAll('.ctrl-ret-drug-item'));
    items.forEach((el, idx) => {
        const active = idx === ctrlRetDrugActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#ffedd5' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function handleCtrlRetFuzzy(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-ret-autocomplete-list');
    list.innerHTML = '';
    ctrlRetDrugActiveIdx = -1;
    if (!val) return;

    const matches = window.ctrlDrugDB.filter(d =>
        d.price_code.toUpperCase().includes(val) ||
        d.inv_code.toUpperCase().includes(val) ||
        d.drug_name.toUpperCase().includes(val)
    ).slice(0, 15);

    matches.forEach((d, idx) => {
        const div = document.createElement('div');
        div.className = 'ctrl-ret-drug-item p-2 border-bottom';
        div.style.cursor = 'pointer';
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
        div.addEventListener('click', () => selectCtrlRetManualDrug(d, e.target, list));
        div.addEventListener('mouseenter', () => {
            ctrlRetDrugActiveIdx = idx;
            highlightCtrlRetDrugItems(list);
        });
        list.appendChild(div);
    });

    if (matches.length > 0) {
        ctrlRetDrugActiveIdx = 0;
        highlightCtrlRetDrugItems(list);
    }
}

function handleCtrlRetFuzzyKeydown(e) {
    const list = document.getElementById('ctrl-ret-autocomplete-list');
    const items = list ? Array.from(list.querySelectorAll('.ctrl-ret-drug-item')) : [];
    if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        ctrlRetDrugActiveIdx = ctrlRetDrugActiveIdx < 0 ? 0 : (ctrlRetDrugActiveIdx + 1) % items.length;
        highlightCtrlRetDrugItems(list);
    } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        ctrlRetDrugActiveIdx = ctrlRetDrugActiveIdx <= 0 ? items.length - 1 : ctrlRetDrugActiveIdx - 1;
        highlightCtrlRetDrugItems(list);
    } else if (e.key === 'Enter' && items.length) {
        e.preventDefault();
        const targetIdx = ctrlRetDrugActiveIdx >= 0 ? ctrlRetDrugActiveIdx : 0;
        items[targetIdx]?.click();
    }
}

async function handleCtrlRetManualQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempRetManualDrug || isNaN(qty) || qty <= 0) { alert("請輸入正確退藥數量"); return; }

    await submitCtrlRetTx({
        mode: '手動',
        raw: '手動退藥',
        patientNo: document.getElementById('ctrlRetManualPatientNo').value.trim(),
        prescribeNo: document.getElementById('ctrlRetManualPrescribeNo').value.trim(),
        prescribeDate: document.getElementById('ctrlRetManualPrescribeDate').value || getRetTodayDateString(),
        returnNo: document.getElementById('ctrlRetManualReturnNo').value.trim(),
        price_code: tempRetManualDrug.price_code,
        inv_code: tempRetManualDrug.inv_code,
        drug_name: tempRetManualDrug.drug_name,
        quantity: Math.abs(qty)
    });
    resetCtrlRetForms();
}

async function submitCtrlRetTx(data) {
    if (typeof window.ensureCtrlOperationUnlocked === 'function') {
        const unlocked = await window.ensureCtrlOperationUnlocked('1-3級管藥退藥作業');
        if (!unlocked) return;
    }
    if (!window.ctrlRetCurrentOperator?.empId) { alert("請先選擇操作藥師"); return; }
    try {
        await API.post("createTransaction", {
            record_category: "調劑",
            station: window.currentUser.station,
            action_type: document.getElementById('ctrlRetActionType').value,
            is_ctrl: 1,
            price_code: data.price_code,
            inv_code: data.inv_code,
            drug_name: data.drug_name,
            quantity: data.quantity,
            input_mode: data.mode,
            raw_barcode: data.raw,
            patient_no: data.patientNo,
            prescribe_no: data.prescribeNo,
            prescribe_date: data.prescribeDate,
            return_no: data.returnNo,
            operator_id: window.ctrlRetCurrentOperator.empId,
            operator_name: window.ctrlRetCurrentOperator.name,
            remark: document.getElementById('ctrlRetRemarkInput').value.trim()
        });
        document.getElementById('ctrlRetRemarkInput').value = '';
        await window.loadTodayCtrlRetList?.();
        window.notifyCtrlTxCompleted?.('return');
    } catch (err) {
        alert("❌ 退藥寫入失敗：" + err.message);
    }
}

function updateCtrlRetDaySwitchUI() {
    const todayStr = getRetTaipeiDateStr(0);
    const yesterdayStr = getRetTaipeiDateStr(-1);
    const targetDate = ctrlRetSelectedDay === 'yesterday' ? yesterdayStr : todayStr;
    const tBtn = document.getElementById('ctrlRetDayTodayBtn');
    const yBtn = document.getElementById('ctrlRetDayYesterdayBtn');
    const badge = document.getElementById('ctrlRetDayDateBadge');

    if (tBtn) {
        tBtn.textContent = `今日 (${todayStr})`;
        tBtn.classList.toggle('active', ctrlRetSelectedDay === 'today');
        tBtn.style.backgroundColor = ctrlRetSelectedDay === 'today' ? '#ea580c' : '';
        tBtn.style.color = ctrlRetSelectedDay === 'today' ? '#fff' : '';
    }
    if (yBtn) {
        yBtn.textContent = `昨日 (${yesterdayStr})`;
        yBtn.classList.toggle('active', ctrlRetSelectedDay === 'yesterday');
        yBtn.style.backgroundColor = ctrlRetSelectedDay === 'yesterday' ? '#ea580c' : '';
        yBtn.style.color = ctrlRetSelectedDay === 'yesterday' ? '#fff' : '';
    }
    if (badge) badge.textContent = targetDate;
}

function bindCtrlRetListControls() {
    updateCtrlRetDaySwitchUI();
    const tBtn = document.getElementById('ctrlRetDayTodayBtn');
    const yBtn = document.getElementById('ctrlRetDayYesterdayBtn');
    const fInp = document.getElementById('ctrlRetFilterInput');

    if (tBtn && tBtn.dataset.bound !== '1') {
        tBtn.dataset.bound = '1';
        tBtn.addEventListener('click', () => {
            ctrlRetSelectedDay = 'today';
            updateCtrlRetDaySwitchUI();
            window.loadTodayCtrlRetList?.();
        });
    }
    if (yBtn && yBtn.dataset.bound !== '1') {
        yBtn.dataset.bound = '1';
        yBtn.addEventListener('click', () => {
            ctrlRetSelectedDay = 'yesterday';
            updateCtrlRetDaySwitchUI();
            window.loadTodayCtrlRetList?.();
        });
    }
    if (fInp && fInp.dataset.bound !== '1') {
        fInp.dataset.bound = '1';
        fInp.addEventListener('input', () => {
            window.loadTodayCtrlRetList?.();
        });
    }
}

window.loadTodayCtrlRetList = async function() {
    bindCtrlRetListControls();
    const tbody = document.getElementById('ctrlRetRecentList');
    const countBadge = document.getElementById('ctrlRetQueueCount');
    if (!tbody) return;

    const todayStr = getRetTaipeiDateStr(0);
    const yesterdayStr = getRetTaipeiDateStr(-1);
    const targetDate = ctrlRetSelectedDay === 'yesterday' ? yesterdayStr : todayStr;
    const minHandoverTime = getRetLatestCompletedHandoverTimeStr();
    const q = (document.getElementById('ctrlRetFilterInput')?.value || '').trim().toUpperCase();
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

    const rows = await API.get("getTransactions", {
        startDate: yesterdayStr,
        endDate: todayStr,
        category: "調劑",
        isCtrl: "1"
    });

    const returnRows = (Array.isArray(rows) ? rows : []).filter(r => {
        const isRet = String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
        if (!isRet) return false;
        if (station && r.station && String(r.station).trim() !== station) return false;
        const tpDt = normalizeRetTaipeiDt(r.created_at);
        if (!tpDt.startsWith(targetDate)) return false;
        if (minHandoverTime && tpDt < minHandoverTime) return false;
        if (q) {
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.operator_name || ''} ${r.action_type || ''} ${r.record_status || ''}`.toUpperCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    if (countBadge) countBadge.innerText = `${returnRows.length} 筆`;

    tbody.innerHTML = returnRows.map(r => {
        const isVoid = r.record_status === '已作廢';
        const rawDt = normalizeRetTaipeiDt(r.created_at);
        const timePart = rawDt.includes(' ') ? rawDt.split(' ')[1] : rawDt;
        const actHtml = renderRetActionCell(r, `voidCtrlReturnRecord(${r.id})`);
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(rawDt)}">${API.escapeHtml(timePart)}</td>
                <td><span class="badge text-dark" style="background-color: #fdba74;">${API.escapeHtml(r.action_type || '退藥')}</span></td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold" style="color: #c2410c;">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td>${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>${actHtml}</td>
            </tr>
        `;
    }).join('') || `<tr><td colspan="8" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無可顯示的管藥退藥紀錄</td></tr>`;
};

window.voidCtrlReturnRecord = async function(txId) {
    if (typeof window.voidTransactionWithAuth === 'function') {
        await window.voidTransactionWithAuth(txId, window.loadTodayCtrlRetList);
    }
};
