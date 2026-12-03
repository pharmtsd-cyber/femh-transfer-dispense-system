// js/transfer.js
let transferList = [];
let tempManualDrug = null;

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('operatorSearchInput')?.addEventListener('input', handleTransOpSearch);
    document.getElementById('resetOperatorBtn')?.addEventListener('click', () => {
        if (window.currentUser) setTransOperator(window.currentUser.empId, window.currentUser.name);
    });
    document.getElementById('modeBarcode')?.addEventListener('change', toggleTransMode);
    document.getElementById('modeManual')?.addEventListener('change', toggleTransMode);
    document.getElementById('barcodeInput')?.addEventListener('keypress', handleTransBarcode);
    document.getElementById('drugSearchInput')?.addEventListener('input', handleTransFuzzy);
    document.getElementById('manualQtyInput')?.addEventListener('keypress', handleTransManualQty);
});

window.initOperatorAndDept = function() {
    if (!window.currentUser) return;
    setTransOperator(window.currentUser.empId, window.currentUser.name);
    const outDept = document.getElementById('outDept');
    const inDept = document.getElementById('inDept');
    if (outDept) outDept.value = '藥品管理組';
    if (inDept && window.currentUser.station) inDept.value = window.currentUser.station;
    loadTodayTransfers();
};

function setTransOperator(id, name) {
    window.currentOperator = { empId: id, name };
    const disp = document.getElementById('operatorNameDisplay');
    if (disp) disp.innerText = id ? `${name} (${id})` : '未指定';
}

function handleTransOpSearch(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('operator-autocomplete-list');
    list.innerHTML = '';
    if (!val) return;
    window.realUserDB.filter(u => u.empId.includes(val) || u.name.includes(val)).slice(0, 10).forEach(u => {
        const div = document.createElement('div');
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> - ${API.escapeHtml(u.name)}`;
        div.addEventListener('click', () => {
            setTransOperator(u.empId, u.name);
            list.innerHTML = '';
            document.getElementById('operatorSearchInput').value = '';
        });
        list.appendChild(div);
    });
}

function toggleTransMode() {
    const isBarcode = document.getElementById('modeBarcode').checked;
    document.getElementById('barcodeSection').classList.toggle('hidden', !isBarcode);
    document.getElementById('manualSection').classList.toggle('hidden', isBarcode);
    document.getElementById('manualQtySection').classList.add('hidden');
}

window.applyTransWorkModeChange = function() {
    if (window.workMode === 'public') setTransOperator('', '');
    else if (window.currentUser) setTransOperator(window.currentUser.empId, window.currentUser.name);
};

async function handleTransBarcode(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = this.value.trim();
    this.value = '';
    if (!raw) return;
    const parts = raw.split(';');
    if (parts.length < 4) { alert("❌ 條碼格式錯誤"); return; }

    const priceCode = parts[1].toUpperCase();
    const drug = window.realDrugDB.find(d => d.price_code.toUpperCase() === priceCode);
    if (!drug) { alert(`❌ 查無批價代碼 ${priceCode}，請先至「藥品主檔維護」新增`); return; }

    let parsedDate = "";
    if (parts.length >= 5 && parts[4].length >= 9) {
        const dStr = parts[4].substring(1, 9);
        if (!isNaN(dStr)) parsedDate = `${dStr.substring(0,4)}-${dStr.substring(4,6)}-${dStr.substring(6,8)}`;
    }

    await submitTransfer({
        mode: '條碼', raw, patientNo: parts[0], prescribeNo: parts[2], prescribeDate: parsedDate,
        price_code: drug.price_code, inv_code: drug.inv_code, drug_name: drug.drug_name,
        quantity: Math.abs(parseInt(parts[3], 10) || 1)
    });
}

function handleTransFuzzy(e) {
    const val = e.target.value.toUpperCase().trim();
    const list = document.getElementById('autocomplete-list');
    list.innerHTML = '';
    if (!val) return;
    window.realDrugDB.filter(d =>
        d.price_code.toUpperCase().includes(val) ||
        d.inv_code.toUpperCase().includes(val) ||
        d.drug_name.toUpperCase().includes(val)
    ).slice(0, 15).forEach(d => {
        const div = document.createElement('div');
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
        div.addEventListener('click', () => {
            tempManualDrug = d;
            list.innerHTML = '';
            e.target.value = '';
            document.getElementById('manualSelectedDrug').innerText = `${d.inv_code} - ${d.drug_name}`;
            document.getElementById('manualQtySection').classList.remove('hidden');
            document.getElementById('manualQtyInput').focus();
        });
        list.appendChild(div);
    });
}

async function handleTransManualQty(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const qty = parseInt(this.value, 10);
    if (!tempManualDrug || isNaN(qty) || qty <= 0) { alert("請輸入正確數量"); return; }
    this.value = '';
    await submitTransfer({
        mode: '手動', raw: '手動輸入', patientNo: '', prescribeNo: '', prescribeDate: '',
        price_code: tempManualDrug.price_code, inv_code: tempManualDrug.inv_code, drug_name: tempManualDrug.drug_name,
        quantity: qty
    });
    document.getElementById('manualQtySection').classList.add('hidden');
    tempManualDrug = null;
}

async function submitTransfer(data) {
    if (!window.currentOperator?.empId) { alert("請先選擇操作藥師"); return; }
    const outDept = document.getElementById('outDept').value;
    const inDept = document.getElementById('inDept').value;
    if (outDept === inDept) { alert("❌ 撥出與撥入單位不可相同"); return; }

    const isCtrl = window.ctrlDrugDB.some(c => c.inv_code === data.inv_code) ? 1 : 0;
    try {
        await API.post("createTransaction", {
            record_category: "調撥",
            station: window.currentUser.station,
            action_type: "調出",
            out_dept: outDept,
            in_dept: inDept,
            is_ctrl: isCtrl,
            price_code: data.price_code,
            inv_code: data.inv_code,
            drug_name: data.drug_name,
            quantity: data.quantity,
            input_mode: data.mode,
            raw_barcode: data.raw,
            patient_no: data.patientNo,
            prescribe_no: data.prescribeNo,
            prescribe_date: data.prescribeDate,
            operator_id: window.currentOperator.empId,
            operator_name: window.currentOperator.name,
            remark: document.getElementById('remarkInput').value.trim()
        });
        document.getElementById('remarkInput').value = '';
        await loadTodayTransfers();
    } catch (err) {
        alert("❌ 調撥寫入失敗：" + err.message);
    }
}

async function loadTodayTransfers() {
    const today = new Date().toISOString().split('T')[0];
    const rows = await API.get("getTransactions", { startDate: today, endDate: today, category: "調撥" });
    transferList = rows;
    const listDiv = document.getElementById('recentList');
    document.getElementById('queueCount').innerText = `${rows.length} 筆`;
    listDiv.innerHTML = rows.map(r => `
        <div class="card mb-2 p-2 shadow-sm border-start border-4 ${r.record_status === '已作廢' ? 'border-secondary opacity-50' : 'border-primary'}">
            <div class="d-flex justify-content-between">
                <strong>${API.escapeHtml(r.inv_code)} (${API.escapeHtml(r.out_dept)} ➔ ${API.escapeHtml(r.in_dept)})</strong>
                <span class="fw-bold text-primary">${r.quantity}</span>
            </div>
            <div class="small text-truncate">${API.escapeHtml(r.drug_name)}</div>
            <div class="small text-muted">👤 ${API.escapeHtml(r.operator_name)} | ${API.escapeHtml(r.created_at)}</div>
        </div>
    `).join('') || '<div class="text-center text-muted mt-5">今日尚無調撥紀錄</div>';
}
