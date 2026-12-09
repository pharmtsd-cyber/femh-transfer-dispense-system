// js/ctrl_drug.js
let tempManualCtrlDrug = null;

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ctrlModeBarcode')?.addEventListener('change', toggleCtrlMode);
    document.getElementById('ctrlModeManual')?.addEventListener('change', toggleCtrlMode);
    document.getElementById('ctrlBarcodeInput')?.addEventListener('keypress', handleCtrlBarcode);
    document.getElementById('ctrlDrugSearchInput')?.addEventListener('input', handleCtrlFuzzy);
    document.getElementById('ctrlManualQtyInput')?.addEventListener('keypress', handleCtrlManualQty);
    document.getElementById('ctrlOperatorSearchInput')?.addEventListener('input', handleCtrlOpSearch);
    document.getElementById('ctrlResetOperatorBtn')?.addEventListener('click', () => {
        if (window.currentUser) setCtrlOp(window.currentUser.empId, window.currentUser.name);
    });
});

window.initCtrlDrugSection = function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    const select = document.getElementById('ctrlActionType');
    const opts = (window.sysParamsDB || []).filter(p => p.title === '管藥作業項目' && p.item_value === -1);
    select.innerHTML = opts.map(o => `<option value="${API.escapeHtml(o.item_name)}">${API.escapeHtml(o.item_name)}</option>`).join('');
    setCtrlOp(window.currentUser.empId, window.currentUser.name);
    loadTodayCtrlList();
};

function setCtrlOp(id, name) {
    window.ctrlCurrentOperator = { empId: id, name };
    document.getElementById('ctrlOperatorDisplay').innerText = id ? `${name} (${id})` : '未指定';
}

function handleCtrlOpSearch(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-operator-autocomplete-list');
    list.innerHTML = '';
    if (!val) return;
    window.realUserDB.filter(u => u.empId.includes(val) || u.name.includes(val)).slice(0, 10).forEach(u => {
        const div = document.createElement('div');
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> - ${API.escapeHtml(u.name)}`;
        div.addEventListener('click', () => {
            setCtrlOp(u.empId, u.name);
            list.innerHTML = '';
            e.target.value = '';
        });
        list.appendChild(div);
    });
}

function toggleCtrlMode() {
    const isBarcode = document.getElementById('ctrlModeBarcode').checked;
    document.getElementById('ctrlBarcodeSection').classList.toggle('hidden', !isBarcode);
    document.getElementById('ctrlManualSection').classList.toggle('hidden', isBarcode);
    document.getElementById('ctrlManualQtySection').classList.add('hidden');
}

window.applyCtrlWorkModeChange = function() {
    if (window.workMode === 'public') setCtrlOp('', '');
    else if (window.currentUser) setCtrlOp(window.currentUser.empId, window.currentUser.name);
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

function handleCtrlFuzzy(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('ctrl-autocomplete-list');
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
            tempManualCtrlDrug = d;
            list.innerHTML = '';
            e.target.value = '';
            document.getElementById('ctrlManualSelectedDrug').innerText = `${d.inv_code} - ${d.drug_name}`;
            document.getElementById('ctrlManualQtySection').classList.remove('hidden');
            document.getElementById('ctrlManualQtyInput').focus();
        });
        list.appendChild(div);
    });
}

async function handleCtrlManualQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempManualCtrlDrug || isNaN(qty) || qty <= 0) { alert("請輸入正確數量"); return; }
    this.value = '';
    await submitCtrlTx({
        mode: '手動', raw: '手動輸入',
        patientNo: document.getElementById('ctrlManualPatientNo').value.trim(),
        prescribeNo: document.getElementById('ctrlManualPrescribeNo').value.trim(),
        prescribeDate: document.getElementById('ctrlManualPrescribeDate').value,
        price_code: tempManualCtrlDrug.price_code, inv_code: tempManualCtrlDrug.inv_code, drug_name: tempManualCtrlDrug.drug_name,
        quantity: -Math.abs(qty)
    });
    document.getElementById('ctrlManualQtySection').classList.add('hidden');
    tempManualCtrlDrug = null;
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
    } catch (err) {
        alert("❌ 管藥寫入失敗：" + err.message);
    }
}

window.loadTodayCtrlList = async function() {
    const today = new Date().toISOString().split('T')[0];
    const rows = await API.get("getTransactions", { startDate: today, endDate: today, category: "調劑", isCtrl: "1" });
    const html = rows.map(r => `
        <div class="card mb-2 p-2 shadow-sm border-start border-4 ${r.record_status === '已作廢' ? 'border-secondary opacity-50' : (r.quantity < 0 ? 'border-danger' : 'border-success')}">
            <div class="d-flex justify-content-between">
                <span><span class="badge bg-danger me-1">${API.escapeHtml(r.action_type)}</span><strong>${API.escapeHtml(r.inv_code)}</strong></span>
                <span class="fw-bold ${r.quantity < 0 ? 'text-danger' : 'text-success'}">${r.quantity}</span>
            </div>
            <div class="small text-truncate">${API.escapeHtml(r.drug_name)}</div>
            <div class="small text-muted">👤 ${API.escapeHtml(r.operator_name)} | ${API.escapeHtml(r.created_at)}</div>
        </div>
    `).join('') || '<div class="text-center text-muted mt-5">今日尚無管藥紀錄</div>';

    ['ctrlRecentList', 'ctrlRetRecentList'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    });
    ['ctrlQueueCount', 'ctrlRetQueueCount'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerText = `${rows.length} 筆`;
    });
};

async function initCtrlDrugWorkItemsAndCursor() {
    if (typeof window.refreshCtrlWorkItems === 'function') {
        await window.refreshCtrlWorkItems();
    }
    if (typeof window.applyCtrlCursorFlow === 'function') {
        window.applyCtrlCursorFlow('dispense');
    }
}

function onCtrlDrugOperatorPicked(opInputEl) {
    if (!opInputEl) return;
    opInputEl.dispatchEvent(new Event('change'));
}

function onCtrlDrugSubmitSuccess() {
    if (typeof window.applyCtrlCursorFlow === 'function') {
        window.applyCtrlCursorFlow('dispense');
    }
}
