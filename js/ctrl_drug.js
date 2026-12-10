// js/ctrl_drug.js
let tempManualCtrlDrug = null;
let ctrlOpActiveIdx = -1;
let ctrlDrugActiveIdx = -1;
let ctrlSelectedDay = 'today'; // 'today' | 'yesterday'

function getCtrlTodayDateString() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().split('T')[0];
}

function getCtrlTaipeiDateStr(offsetDays = 0) {
    const d = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
    return d.toISOString().split('T')[0];
}

function normalizeCtrlTaipeiDt(raw) {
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

function getLatestCompletedHandoverTimeForCtrl() {
    const list = Array.isArray(window.handoverList) ? window.handoverList : [];
    const doneTimes = list
        .filter(h => h && String(h.check_status || '').trim() === '已完成')
        .map(h => normalizeCtrlTaipeiDt(h.locked_end || h.completed_at || h.created_at || ''))
        .filter(Boolean)
        .sort((a, b) => b.localeCompare(a));
    return doneTimes[0] || '';
}

function canVoidCtrlRecord(r) {
    if (!r) return false;
    if (typeof window.canVoidTransactionRow === 'function') {
        return window.canVoidTransactionRow(r);
    }
    return r.record_status !== '已作廢' && String(r.sap_status || '').trim() === '';
}

function renderCtrlActionCell(r, handlerJs) {
    if (typeof window.renderVoidOrDetailActionBtn === 'function') {
        return window.renderVoidOrDetailActionBtn(r, handlerJs, 'btn-outline-danger');
    }
    if (r && r.record_status === '已作廢') {
        return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(normalizeCtrlTaipeiDt(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`;
    }
    if (canVoidCtrlRecord(r)) {
        return `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="${handlerJs}">作廢</button>`;
    }
    if (r && r.sap_status) {
        return `<span class="badge bg-info text-dark">${API.escapeHtml(r.sap_status)}</span>`;
    }
    return '-';
}

function resetCtrlDrugManualForm() {
    tempManualCtrlDrug = null;
    ctrlDrugActiveIdx = -1;
    const searchInput = document.getElementById('ctrlDrugSearchInput');
    const list = document.getElementById('ctrl-autocomplete-list');
    const qtySection = document.getElementById('ctrlManualQtySection');
    const dateInput = document.getElementById('ctrlManualPrescribeDate');
    const patInput = document.getElementById('ctrlManualPatientNo');
    const presInput = document.getElementById('ctrlManualPrescribeNo');
    const qtyInput = document.getElementById('ctrlManualQtyInput');
    const remarkInput = document.getElementById('ctrlRemarkInput');

    if (searchInput) searchInput.value = '';
    if (list) list.innerHTML = '';
    if (qtySection) qtySection.classList.add('hidden');
    if (dateInput) {
        dateInput.value = getCtrlTodayDateString();
        dateInput.dataset.userEdited = '0';
    }
    if (patInput) patInput.value = '';
    if (presInput) presInput.value = '';
    if (qtyInput) qtyInput.value = '';
    if (remarkInput) remarkInput.value = '';
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ctrlModeBarcode')?.addEventListener('change', toggleCtrlMode);
    document.getElementById('ctrlModeManual')?.addEventListener('change', toggleCtrlMode);
    document.getElementById('ctrlBarcodeInput')?.addEventListener('keypress', handleCtrlBarcode);
    document.getElementById('ctrlDrugSearchInput')?.addEventListener('input', handleCtrlFuzzy);
    document.getElementById('ctrlDrugSearchInput')?.addEventListener('keydown', handleCtrlFuzzyKeydown);
    document.getElementById('ctrlManualQtyInput')?.addEventListener('keypress', handleCtrlManualQty);
    document.getElementById('ctrlOperatorSearchInput')?.addEventListener('input', handleCtrlOpSearch);
    document.getElementById('ctrlOperatorSearchInput')?.addEventListener('keydown', handleCtrlOpKeydown);
    document.getElementById('ctrlResetOperatorBtn')?.addEventListener('click', () => {
        if (window.currentUser) setCtrlOp(window.currentUser.empId, window.currentUser.name);
        window.applyCtrlCursorFlow?.('dispense');
    });

    const dateEl = document.getElementById('ctrlManualPrescribeDate');
    if (dateEl) {
        dateEl.value = getCtrlTodayDateString();
        dateEl.addEventListener('change', () => {
            dateEl.dataset.userEdited = '1';
            setTimeout(() => document.getElementById('ctrlManualPatientNo')?.focus(), 40);
        });
    }

    bindCtrlDispenseListControls();
});

window.initCtrlDrugSection = async function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    window.refreshCtrlWorkItems?.();
    resetCtrlDrugManualForm();
    setCtrlOp(window.currentUser.empId, window.currentUser.name);

    if (!Array.isArray(window.handoverList) || window.handoverList.length === 0) {
        try {
            window.handoverList = await API.get("getHandovers", { station: window.currentUser.station });
        } catch (_) {}
    }
    await loadTodayCtrlList();
};

function setCtrlOp(id, name) {
    window.ctrlCurrentOperator = { empId: id, name };
    document.getElementById('ctrlOperatorDisplay').innerText = id ? `${name} (${id})` : '未指定';
}

function pickCtrlOpUser(u, inputEl, listEl) {
    if (!u) return;
    setCtrlOp(u.empId, u.name);
    if (listEl) listEl.innerHTML = '';
    if (inputEl) inputEl.value = `${u.name} (${u.empId})`;
    ctrlOpActiveIdx = -1;
    window.notifyCtrlOperatorSelected?.('dispense');
}

function highlightCtrlOpItems(list) {
    const items = Array.from(list.querySelectorAll('.ctrl-op-item'));
    items.forEach((el, idx) => {
        const active = idx === ctrlOpActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#ffe5e8' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function handleCtrlOpSearch(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-operator-autocomplete-list');
    list.innerHTML = '';
    ctrlOpActiveIdx = -1;
    if (!val) return;

    const matches = (window.realUserDB || [])
        .filter(u => (u.empId || '').toUpperCase().includes(val) || (u.name || '').toUpperCase().includes(val))
        .slice(0, 10);

    matches.forEach((u, idx) => {
        const div = document.createElement('div');
        div.className = 'ctrl-op-item p-2 border-bottom';
        div.style.cursor = 'pointer';
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> - ${API.escapeHtml(u.name)}`;
        div.addEventListener('click', () => pickCtrlOpUser(u, e.target, list));
        div.addEventListener('mouseenter', () => {
            ctrlOpActiveIdx = idx;
            highlightCtrlOpItems(list);
        });
        list.appendChild(div);
    });

    if (matches.length > 0) {
        ctrlOpActiveIdx = 0;
        highlightCtrlOpItems(list);
    }
}

function handleCtrlOpKeydown(e) {
    const list = document.getElementById('ctrl-operator-autocomplete-list');
    const items = list ? Array.from(list.querySelectorAll('.ctrl-op-item')) : [];

    if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        ctrlOpActiveIdx = ctrlOpActiveIdx < 0 ? 0 : (ctrlOpActiveIdx + 1) % items.length;
        highlightCtrlOpItems(list);
    } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        ctrlOpActiveIdx = ctrlOpActiveIdx <= 0 ? items.length - 1 : ctrlOpActiveIdx - 1;
        highlightCtrlOpItems(list);
    } else if (e.key === 'Enter') {
        e.preventDefault();
        if (items.length) {
            const targetIdx = ctrlOpActiveIdx >= 0 ? ctrlOpActiveIdx : 0;
            items[targetIdx]?.click();
        } else if (window.ctrlCurrentOperator?.empId) {
            window.notifyCtrlOperatorSelected?.('dispense');
        }
    }
}

function toggleCtrlMode() {
    const isBarcode = document.getElementById('ctrlModeBarcode').checked;
    document.getElementById('ctrlBarcodeSection').classList.toggle('hidden', !isBarcode);
    document.getElementById('ctrlManualSection').classList.toggle('hidden', isBarcode);
    document.getElementById('ctrlManualQtySection').classList.add('hidden');
    if (!isBarcode) {
        const dateEl = document.getElementById('ctrlManualPrescribeDate');
        if (dateEl && !dateEl.value) dateEl.value = getCtrlTodayDateString();
    }
}

window.applyCtrlWorkModeChange = function() {
    if (window.workMode === 'public') setCtrlOp('', '');
    else if (window.currentUser) setCtrlOp(window.currentUser.empId, window.currentUser.name);
    window.applyCtrlCursorFlow?.('dispense');
};

async function handleCtrlBarcode(e) {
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

    await submitCtrlTx({
        mode: '條碼', raw, patientNo: parts[0], prescribeNo: parts[2], prescribeDate: parsedDate,
        price_code: drug.price_code, inv_code: drug.inv_code, drug_name: drug.drug_name,
        quantity: -Math.abs(parseInt(parts[3], 10) || 1)
    });
}

function selectCtrlManualDrug(d, inputEl, listEl) {
    if (!d) return;
    tempManualCtrlDrug = d;
    ctrlDrugActiveIdx = -1;
    if (listEl) listEl.innerHTML = '';
    if (inputEl) inputEl.value = `${d.inv_code} - ${d.drug_name}`;

    const dateEl = document.getElementById('ctrlManualPrescribeDate');
    if (dateEl && dateEl.dataset.userEdited !== '1' && !dateEl.value) {
        dateEl.value = getCtrlTodayDateString();
    } else if (dateEl && !dateEl.value) {
        dateEl.value = getCtrlTodayDateString();
    }

    document.getElementById('ctrlManualSelectedDrug').innerText = `${d.inv_code} - ${d.drug_name}`;
    document.getElementById('ctrlManualQtySection').classList.remove('hidden');
    setTimeout(() => document.getElementById('ctrlManualPatientNo')?.focus(), 40);
}

function highlightCtrlDrugItems(list) {
    const items = Array.from(list.querySelectorAll('.ctrl-drug-item'));
    items.forEach((el, idx) => {
        const active = idx === ctrlDrugActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#ffe5e8' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function handleCtrlFuzzy(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-autocomplete-list');
    list.innerHTML = '';
    ctrlDrugActiveIdx = -1;
    if (!val) return;

    const matches = window.ctrlDrugDB.filter(d =>
        d.price_code.toUpperCase().includes(val) ||
        d.inv_code.toUpperCase().includes(val) ||
        d.drug_name.toUpperCase().includes(val)
    ).slice(0, 15);

    matches.forEach((d, idx) => {
        const div = document.createElement('div');
        div.className = 'ctrl-drug-item p-2 border-bottom';
        div.style.cursor = 'pointer';
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
        div.addEventListener('click', () => selectCtrlManualDrug(d, e.target, list));
        div.addEventListener('mouseenter', () => {
            ctrlDrugActiveIdx = idx;
            highlightCtrlDrugItems(list);
        });
        list.appendChild(div);
    });

    if (matches.length > 0) {
        ctrlDrugActiveIdx = 0;
        highlightCtrlDrugItems(list);
    }
}

function handleCtrlFuzzyKeydown(e) {
    const list = document.getElementById('ctrl-autocomplete-list');
    const items = list ? Array.from(list.querySelectorAll('.ctrl-drug-item')) : [];
    if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        ctrlDrugActiveIdx = ctrlDrugActiveIdx < 0 ? 0 : (ctrlDrugActiveIdx + 1) % items.length;
        highlightCtrlDrugItems(list);
    } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        ctrlDrugActiveIdx = ctrlDrugActiveIdx <= 0 ? items.length - 1 : ctrlDrugActiveIdx - 1;
        highlightCtrlDrugItems(list);
    } else if (e.key === 'Enter' && items.length) {
        e.preventDefault();
        const targetIdx = ctrlDrugActiveIdx >= 0 ? ctrlDrugActiveIdx : 0;
        items[targetIdx]?.click();
    }
}

async function handleCtrlManualQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempManualCtrlDrug || isNaN(qty) || qty <= 0) { alert("請輸入正確數量"); return; }

    await submitCtrlTx({
        mode: '手動',
        raw: '手動輸入',
        patientNo: document.getElementById('ctrlManualPatientNo').value.trim(),
        prescribeNo: document.getElementById('ctrlManualPrescribeNo').value.trim(),
        prescribeDate: document.getElementById('ctrlManualPrescribeDate').value || getCtrlTodayDateString(),
        price_code: tempManualCtrlDrug.price_code,
        inv_code: tempManualCtrlDrug.inv_code,
        drug_name: tempManualCtrlDrug.drug_name,
        quantity: -Math.abs(qty)
    });
    resetCtrlDrugManualForm();
}

async function submitCtrlTx(data) {
    if (typeof window.ensureCtrlOperationUnlocked === 'function') {
        const unlocked = await window.ensureCtrlOperationUnlocked('1-3級管藥調劑作業');
        if (!unlocked) return;
    }
    if (!window.ctrlCurrentOperator?.empId) { alert("請先選擇操作藥師"); return; }
    try {
        await API.post("createTransaction", {
            record_category: "調劑",
            station: window.currentUser.station,
            action_type: document.getElementById('ctrlActionType').value,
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
            operator_id: window.ctrlCurrentOperator.empId,
            operator_name: window.ctrlCurrentOperator.name,
            remark: document.getElementById('ctrlRemarkInput').value.trim()
        });
        document.getElementById('ctrlRemarkInput').value = '';
        await loadTodayCtrlList();
        window.notifyCtrlTxCompleted?.('dispense');
    } catch (err) {
        alert("❌ 管藥寫入失敗：" + err.message);
    }
}

function updateCtrlDaySwitchUI() {
    const todayStr = getCtrlTaipeiDateStr(0);
    const yesterdayStr = getCtrlTaipeiDateStr(-1);
    const targetDate = ctrlSelectedDay === 'yesterday' ? yesterdayStr : todayStr;
    const tBtn = document.getElementById('ctrlDayTodayBtn');
    const yBtn = document.getElementById('ctrlDayYesterdayBtn');
    const badge = document.getElementById('ctrlDayDateBadge');

    if (tBtn) {
        tBtn.textContent = `今日 (${todayStr})`;
        tBtn.classList.toggle('btn-danger', ctrlSelectedDay === 'today');
        tBtn.classList.toggle('active', ctrlSelectedDay === 'today');
        tBtn.classList.toggle('btn-outline-danger', ctrlSelectedDay !== 'today');
    }
    if (yBtn) {
        yBtn.textContent = `昨日 (${yesterdayStr})`;
        yBtn.classList.toggle('btn-danger', ctrlSelectedDay === 'yesterday');
        yBtn.classList.toggle('active', ctrlSelectedDay === 'yesterday');
        yBtn.classList.toggle('btn-outline-danger', ctrlSelectedDay !== 'yesterday');
    }
    if (badge) badge.textContent = targetDate;
}

function bindCtrlDispenseListControls() {
    updateCtrlDaySwitchUI();
    const tBtn = document.getElementById('ctrlDayTodayBtn');
    const yBtn = document.getElementById('ctrlDayYesterdayBtn');
    const fInp = document.getElementById('ctrlFilterInput');

    if (tBtn && tBtn.dataset.bound !== '1') {
        tBtn.dataset.bound = '1';
        tBtn.addEventListener('click', () => {
            ctrlSelectedDay = 'today';
            updateCtrlDaySwitchUI();
            window.loadTodayCtrlList?.();
        });
    }
    if (yBtn && yBtn.dataset.bound !== '1') {
        yBtn.dataset.bound = '1';
        yBtn.addEventListener('click', () => {
            ctrlSelectedDay = 'yesterday';
            updateCtrlDaySwitchUI();
            window.loadTodayCtrlList?.();
        });
    }
    if (fInp && fInp.dataset.bound !== '1') {
        fInp.dataset.bound = '1';
        fInp.addEventListener('input', () => {
            window.loadTodayCtrlList?.();
        });
    }
}

window.loadTodayCtrlList = async function() {
    bindCtrlDispenseListControls();
    const tbody = document.getElementById('ctrlRecentList');
    const countBadge = document.getElementById('ctrlQueueCount');
    if (!tbody) return;

    const todayStr = getCtrlTaipeiDateStr(0);
    const yesterdayStr = getCtrlTaipeiDateStr(-1);
    const targetDate = ctrlSelectedDay === 'yesterday' ? yesterdayStr : todayStr;
    const minHandoverTime = getLatestCompletedHandoverTimeForCtrl();
    const q = (document.getElementById('ctrlFilterInput')?.value || '').trim().toUpperCase();
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

    const rows = await API.get("getTransactions", {
        startDate: yesterdayStr,
        endDate: todayStr,
        category: "調劑",
        isCtrl: "1"
    });

    const dispenseRows = (Array.isArray(rows) ? rows : []).filter(r => {
        if (String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0) return false;
        if (station && r.station && String(r.station).trim() !== station) return false;
        const tpDt = normalizeCtrlTaipeiDt(r.created_at);
        if (!tpDt.startsWith(targetDate)) return false;
        if (minHandoverTime && tpDt < minHandoverTime) return false;
        if (q) {
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.operator_name || ''} ${r.action_type || ''} ${r.record_status || ''}`.toUpperCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    if (countBadge) countBadge.innerText = `${dispenseRows.length} 筆`;

    tbody.innerHTML = dispenseRows.map(r => {
        const isVoid = r.record_status === '已作廢';
        const rawDt = normalizeCtrlTaipeiDt(r.created_at);
        const timePart = rawDt.includes(' ') ? rawDt.split(' ')[1] : rawDt;
        const actHtml = renderCtrlActionCell(r, `voidCtrlDispenseRecord(${r.id})`);
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(rawDt)}">${API.escapeHtml(timePart)}</td>
                <td><span class="badge bg-danger">${API.escapeHtml(r.action_type || '調劑')}</span></td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold text-danger">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td>${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>${actHtml}</td>
            </tr>
        `;
    }).join('') || `<tr><td colspan="8" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無可顯示的管藥調劑紀錄</td></tr>`;
};

window.voidCtrlDispenseRecord = async function(txId) {
    if (typeof window.voidTransactionWithAuth === 'function') {
        await window.voidTransactionWithAuth(txId, window.loadTodayCtrlList);
    }
};
