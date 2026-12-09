// js/ctrl_return.js
let tempRetBarcodeData = null;
let tempRetManualDrug = null;
let ctrlRetOpActiveIdx = -1;

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ctrlRetModeBarcode')?.addEventListener('change', toggleCtrlRetMode);
    document.getElementById('ctrlRetModeManual')?.addEventListener('change', toggleCtrlRetMode);
    document.getElementById('ctrlRetBarcodeInput')?.addEventListener('keypress', handleCtrlRetBarcode);
    document.getElementById('ctrlRetBarcodeQty')?.addEventListener('keypress', handleCtrlRetBarcodeQty);
    document.getElementById('ctrlRetCancelBarcodeBtn')?.addEventListener('click', () => {
        tempRetBarcodeData = null;
        document.getElementById('ctrlRetBarcodeConfirmSection').classList.add('hidden');
    });
    document.getElementById('ctrlRetDrugSearchInput')?.addEventListener('input', handleCtrlRetFuzzy);
    document.getElementById('ctrlRetManualQtyInput')?.addEventListener('keypress', handleCtrlRetManualQty);
    document.getElementById('ctrlRetOperatorSearchInput')?.addEventListener('input', handleCtrlRetOpSearch);
    document.getElementById('ctrlRetOperatorSearchInput')?.addEventListener('keydown', handleCtrlRetOpKeydown);
    document.getElementById('ctrlRetResetOperatorBtn')?.addEventListener('click', () => {
        if (window.currentUser) setCtrlRetOp(window.currentUser.empId, window.currentUser.name);
        window.applyCtrlCursorFlow?.('return');
    });
});

window.initCtrlReturnSection = function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlRetStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    window.refreshCtrlWorkItems?.();
    setCtrlRetOp(window.currentUser.empId, window.currentUser.name);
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
        el.style.backgroundColor = active ? '#ffe5e8' : '';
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

    tempRetBarcodeData = {
        mode: '條碼', raw, patientNo: parts[0], prescribeNo: parts[2], prescribeDate: parsedDate,
        price_code: drug.price_code, inv_code: drug.inv_code, drug_name: drug.drug_name
    };
    document.getElementById('ctrlRetParsedDrug').innerText = `${drug.inv_code} - ${drug.drug_name}`;
    document.getElementById('ctrlRetParsedPatient').innerText = parts[0];
    document.getElementById('ctrlRetParsedPrescribe').innerText = parts[2];
    document.getElementById('ctrlRetParsedDate').innerText = parsedDate;
    document.getElementById('ctrlRetBarcodeQty').value = Math.abs(parseInt(parts[3], 10) || 1);
    document.getElementById('ctrlRetBarcodeConfirmSection').classList.remove('hidden');
    document.getElementById('ctrlRetBarcodeQty').focus();
}

async function handleCtrlRetBarcodeQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempRetBarcodeData || isNaN(qty) || qty <= 0) return;
    await submitCtrlRetTx({
        ...tempRetBarcodeData,
        returnNo: document.getElementById('ctrlRetBarcodeReturnNo').value.trim(),
        quantity: Math.abs(qty)
    });
    tempRetBarcodeData = null;
    document.getElementById('ctrlRetBarcodeConfirmSection').classList.add('hidden');
}

function handleCtrlRetFuzzy(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-ret-autocomplete-list');
    list.innerHTML = '';
    if (!val) return;
    window.ctrlDrugDB.filter(d =>
        d.price_code.toUpperCase().includes(val) ||
        d.inv_code.toUpperCase().includes(val) ||
        d.drug_name.toUpperCase().includes(val)
    ).slice(0, 15).forEach(d => {
        const div = document.createElement('div');
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
        div.addEventListener('click', () => {
            tempRetManualDrug = d;
            list.innerHTML = '';
            e.target.value = '';
            document.getElementById('ctrlRetManualSelectedDrug').innerText = `${d.inv_code} - ${d.drug_name}`;
            document.getElementById('ctrlRetManualQtySection').classList.remove('hidden');
            document.getElementById('ctrlRetManualQtyInput').focus();
        });
        list.appendChild(div);
    });
}

async function handleCtrlRetManualQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempRetManualDrug || isNaN(qty) || qty <= 0) return;
    this.value = '';
    await submitCtrlRetTx({
        mode: '手動', raw: '手動退藥',
        patientNo: document.getElementById('ctrlRetManualPatientNo').value.trim(),
        prescribeNo: document.getElementById('ctrlRetManualPrescribeNo').value.trim(),
        prescribeDate: document.getElementById('ctrlRetManualPrescribeDate').value,
        returnNo: document.getElementById('ctrlRetManualReturnNo').value.trim(),
        price_code: tempRetManualDrug.price_code, inv_code: tempRetManualDrug.inv_code, drug_name: tempRetManualDrug.drug_name,
        quantity: Math.abs(qty)
    });
    document.getElementById('ctrlRetManualQtySection').classList.add('hidden');
    tempRetManualDrug = null;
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
        await window.loadTodayCtrlList?.();
        window.notifyCtrlTxCompleted?.('return');
    } catch (err) {
        alert("❌ 退藥寫入失敗：" + err.message);
    }
}
