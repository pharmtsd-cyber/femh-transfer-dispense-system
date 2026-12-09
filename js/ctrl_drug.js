// js/ctrl_drug.js
let tempManualCtrlDrug = null;
let ctrlOpActiveIdx = -1;
let ctrlDrugActiveIdx = -1;

function getTodayDateString() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().split('T')[0];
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
        dateInput.value = getTodayDateString();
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
        dateEl.value = getTodayDateString();
        dateEl.addEventListener('change', () => {
            dateEl.dataset.userEdited = '1';
            setTimeout(() => document.getElementById('ctrlManualPatientNo')?.focus(), 40);
        });
    }
});

window.initCtrlDrugSection = function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    window.refreshCtrlWorkItems?.();
    resetCtrlDrugManualForm();
    setCtrlOp(window.currentUser.empId, window.currentUser.name);
    loadTodayCtrlList();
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
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> -${API.escapeHtml(u.name)}`;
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
        if (dateEl && !dateEl.value) dateEl.value = getTodayDateString();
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
    if (!drug) { alert(`❌ 批價代碼 ${priceCode} 非啟用中之管制藥！`); return; }  let parsedDate = ""; if (parts.length >= 5 && parts[4].length >= 9) { const dStr = parts[4].substring(1, 9); if (!isNaN(dStr)) parsedDate = `${dStr.substring(0,4)}-${dStr.substring(4,6)}-${dStr.substring(6,8)}`;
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
    if (inputEl) inputEl.value = `${d.inv_code} -${d.drug_name}`;

    const dateEl = document.getElementById('ctrlManualPrescribeDate');
    if (dateEl && dateEl.dataset.userEdited !== '1' && !dateEl.value) {
        dateEl.value = getTodayDateString();
    } else if (dateEl && !dateEl.value) {
        dateEl.value = getTodayDateString();
    }

    document.getElementById('ctrlManualSelectedDrug').innerText = `${d.inv_code} -${d.drug_name}`;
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
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`; div.addEventListener('click', () => selectCtrlManualDrug(d, e.target, list)); div.addEventListener('mouseenter', () => { ctrlDrugActiveIdx = idx; highlightCtrlDrugItems(list); }); list.appendChild(div); });  if (matches.length > 0) { ctrlDrugActiveIdx = 0; highlightCtrlDrugItems(list); } }  function handleCtrlFuzzyKeydown(e) { const list = document.getElementById('ctrl-autocomplete-list'); const items = list ? Array.from(list.querySelectorAll('.ctrl-drug-item')) : []; if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); ctrlDrugActiveIdx = ctrlDrugActiveIdx < 0 ? 0 : (ctrlDrugActiveIdx + 1) \% items.length; highlightCtrlDrugItems(list); } else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); ctrlDrugActiveIdx = ctrlDrugActiveIdx <= 0 ? items.length - 1 : ctrlDrugActiveIdx - 1; highlightCtrlDrugItems(list); } else if (e.key === 'Enter' && items.length) { e.preventDefault(); const targetIdx = ctrlDrugActiveIdx >= 0 ? ctrlDrugActiveIdx : 0; items[targetIdx]?.click(); } }  async function handleCtrlManualQty(e) { if (e.key !== 'Enter') return; e.preventDefault(); const qty = parseInt(this.value, 10); if (!tempManualCtrlDrug \vert{}\vert{} isNaN(qty) \vert{}\vert{} qty <= 0) { alert("請輸入正確數量"); return; }  await submitCtrlTx({ mode: '手動', raw: '手動輸入', patientNo: document.getElementById('ctrlManualPatientNo').value.trim(), prescribeNo: document.getElementById('ctrlManualPrescribeNo').value.trim(), prescribeDate: document.getElementById('ctrlManualPrescribeDate').value \vert{}\vert{} getTodayDateString(), price_code: tempManualCtrlDrug.price_code, inv_code: tempManualCtrlDrug.inv_code, drug_name: tempManualCtrlDrug.drug_name, quantity: -Math.abs(qty) }); resetCtrlDrugManualForm(); }  async function submitCtrlTx(data) { if (typeof window.ensureCtrlOperationUnlocked === 'function') { const unlocked = await window.ensureCtrlOperationUnlocked('1-3級管藥調劑作業'); if (!unlocked) return; } if (!window.ctrlCurrentOperator?.empId) { alert("請先選擇操作藥師"); return; } try { await API.post("createTransaction", { record_category: "調劑", station: window.currentUser.station, action_type: document.getElementById('ctrlActionType').value, is_ctrl: 1, price_code: data.price_code, inv_code: data.inv_code, drug_name: data.drug_name, quantity: data.quantity, input_mode: data.mode, raw_barcode: data.raw, patient_no: data.patientNo, prescribe_no: data.prescribeNo, prescribe_date: data.prescribeDate, operator_id: window.ctrlCurrentOperator.empId, operator_name: window.ctrlCurrentOperator.name, remark: document.getElementById('ctrlRemarkInput').value.trim() }); document.getElementById('ctrlRemarkInput').value = ''; await loadTodayCtrlList(); window.notifyCtrlTxCompleted?.('dispense'); } catch (err) { alert("❌ 管藥寫入失敗：" + err.message); } }  window.loadTodayCtrlList = async function() { const tbody = document.getElementById('ctrlRecentList'); const countBadge = document.getElementById('ctrlQueueCount'); if (!tbody) return;  const today = getTodayDateString(); const rows = await API.get("getTransactions", { startDate: today, endDate: today, category: "調劑", isCtrl: "1" }); const dispenseRows = (Array.isArray(rows) ? rows : []).filter(r => !(String(r.action_type \vert{}\vert{} '').includes('退藥')) && Number(r.quantity) <= 0 );  if (countBadge) countBadge.innerText = `${dispenseRows.length} 筆`;

    tbody.innerHTML = dispenseRows.map(r => {
        const isVoid = r.record_status === '已作廢';
        const rawDt = String(r.created_at || '');
        const timePart = rawDt.includes(' ') ? rawDt.split(' ')[1] : rawDt;
        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(rawDt)}">${API.escapeHtml(timePart)}</td>
                <td><span class="badge bg-danger">${API.escapeHtml(r.action_type || '調劑')}</span></td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold text-danger">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>
                    ${!isVoid
                        ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidCtrlDispenseRecord(${r.id})">作廢</button>`
                        : '-'}
                </td>
            </tr>
        `;
    }).join('') || `<tr><td colspan="6" class="text-muted py-3">今日尚無管藥調劑紀錄</td></tr>`;
};

window.voidCtrlDispenseRecord = async function(txId) {
    if (typeof window.voidTransactionWithAuth === 'function') {
        await window.voidTransactionWithAuth(txId, window.loadTodayCtrlList);
    }
};
```[cite: 9]

---

### 2. `js/ctrl_return.js`

```javascript
// js/ctrl_return.js
let tempRetBarcodeData = null;
let tempRetManualDrug = null;
let ctrlRetOpActiveIdx = -1;
let ctrlRetDrugActiveIdx = -1;

function getRetTodayDateString() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().split('T')[0];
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
});

window.initCtrlReturnSection = function() {
    if (!window.currentUser?.station) return;
    window.syncCtrlWorkLockUI?.();
    document.getElementById('ctrlRetStationDisplay').innerText = `📍 目前工作站：${window.currentUser.station}`;
    window.refreshCtrlWorkItems?.();
    resetCtrlRetForms();
    setCtrlRetOp(window.currentUser.empId, window.currentUser.name);
    window.loadTodayCtrlRetList?.();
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
        div.innerHTML = `<strong>${API.escapeHtml(u.empId)}</strong> -${API.escapeHtml(u.name)}`;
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
    if (!drug) { alert(`❌ 批價代碼 ${priceCode} 非啟用中之管制藥！`); return; }  let parsedDate = ""; if (parts.length >= 5 && parts[4].length >= 9) { const dStr = parts[4].substring(1, 9); if (!isNaN(dStr)) parsedDate = `${dStr.substring(0,4)}-${dStr.substring(4,6)}-${dStr.substring(6,8)}`;
    }

    const prescribeNo = (parts[2] || '').trim();
    const defaultQty = Math.abs(parseInt(parts[3], 10) || 1);
    tempRetBarcodeData = {
        mode: '條碼', raw, patientNo: parts[0], prescribeNo, prescribeDate: parsedDate,
        price_code: drug.price_code, inv_code: drug.inv_code, drug_name: drug.drug_name
    };
    document.getElementById('ctrlRetParsedDrug').innerText = `${drug.inv_code} -${drug.drug_name}`;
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
    if (inputEl) inputEl.value = `${d.inv_code} -${d.drug_name}`;

    const dateEl = document.getElementById('ctrlRetManualPrescribeDate');
    if (dateEl && !dateEl.value) {
        dateEl.value = getRetTodayDateString();
    }

    document.getElementById('ctrlRetManualSelectedDrug').innerText = `${d.inv_code} -${d.drug_name}`;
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
        div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`; div.addEventListener('click', () => selectCtrlRetManualDrug(d, e.target, list)); div.addEventListener('mouseenter', () => { ctrlRetDrugActiveIdx = idx; highlightCtrlRetDrugItems(list); }); list.appendChild(div); });  if (matches.length > 0) { ctrlRetDrugActiveIdx = 0; highlightCtrlRetDrugItems(list); } }  function handleCtrlRetFuzzyKeydown(e) { const list = document.getElementById('ctrl-ret-autocomplete-list'); const items = list ? Array.from(list.querySelectorAll('.ctrl-ret-drug-item')) : []; if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); ctrlRetDrugActiveIdx = ctrlRetDrugActiveIdx < 0 ? 0 : (ctrlRetDrugActiveIdx + 1) \% items.length; highlightCtrlRetDrugItems(list); } else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); ctrlRetDrugActiveIdx = ctrlRetDrugActiveIdx <= 0 ? items.length - 1 : ctrlRetDrugActiveIdx - 1; highlightCtrlRetDrugItems(list); } else if (e.key === 'Enter' && items.length) { e.preventDefault(); const targetIdx = ctrlRetDrugActiveIdx >= 0 ? ctrlRetDrugActiveIdx : 0; items[targetIdx]?.click(); } }  async function handleCtrlRetManualQty(e) { if (e.key !== 'Enter') return; e.preventDefault(); const qty = parseInt(this.value, 10); if (!tempRetManualDrug \vert{}\vert{} isNaN(qty) \vert{}\vert{} qty <= 0) { alert("請輸入正確退藥數量"); return; }  await submitCtrlRetTx({ mode: '手動', raw: '手動退藥', patientNo: document.getElementById('ctrlRetManualPatientNo').value.trim(), prescribeNo: document.getElementById('ctrlRetManualPrescribeNo').value.trim(), prescribeDate: document.getElementById('ctrlRetManualPrescribeDate').value \vert{}\vert{} getRetTodayDateString(), returnNo: document.getElementById('ctrlRetManualReturnNo').value.trim(), price_code: tempRetManualDrug.price_code, inv_code: tempRetManualDrug.inv_code, drug_name: tempRetManualDrug.drug_name, quantity: Math.abs(qty) }); resetCtrlRetForms(); }  async function submitCtrlRetTx(data) { if (typeof window.ensureCtrlOperationUnlocked === 'function') { const unlocked = await window.ensureCtrlOperationUnlocked('1-3級管藥退藥作業'); if (!unlocked) return; } if (!window.ctrlRetCurrentOperator?.empId) { alert("請先選擇操作藥師"); return; } try { await API.post("createTransaction", { record_category: "調劑", station: window.currentUser.station, action_type: document.getElementById('ctrlRetActionType').value, is_ctrl: 1, price_code: data.price_code, inv_code: data.inv_code, drug_name: data.drug_name, quantity: data.quantity, input_mode: data.mode, raw_barcode: data.raw, patient_no: data.patientNo, prescribe_no: data.prescribeNo, prescribe_date: data.prescribeDate, return_no: data.returnNo, operator_id: window.ctrlRetCurrentOperator.empId, operator_name: window.ctrlRetCurrentOperator.name, remark: document.getElementById('ctrlRetRemarkInput').value.trim() }); document.getElementById('ctrlRetRemarkInput').value = ''; await window.loadTodayCtrlRetList?.(); window.notifyCtrlTxCompleted?.('return'); } catch (err) { alert("❌ 退藥寫入失敗：" + err.message); } }  window.loadTodayCtrlRetList = async function() { const tbody = document.getElementById('ctrlRetRecentList'); const countBadge = document.getElementById('ctrlRetQueueCount'); if (!tbody) return;  const today = getRetTodayDateString(); const rows = await API.get("getTransactions", { startDate: today, endDate: today, category: "調劑", isCtrl: "1" }); const returnRows = (Array.isArray(rows) ? rows : []).filter(r => String(r.action_type \vert{}\vert{} '').includes('退藥') \vert{}\vert{} Number(r.quantity) > 0 );  if (countBadge) countBadge.innerText = `${returnRows.length} 筆`;

    tbody.innerHTML = returnRows.map(r => {
        const isVoid = r.record_status === '已作廢';
        const rawDt = String(r.created_at || '');
        const timePart = rawDt.includes(' ') ? rawDt.split(' ')[1] : rawDt;
        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(rawDt)}">${API.escapeHtml(timePart)}</td>
                <td><span class="badge text-dark" style="background-color: #fdba74;">${API.escapeHtml(r.action_type || '退藥')}</span></td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold" style="color: #c2410c;">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>
                    ${!isVoid
                        ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-2" onclick="voidCtrlReturnRecord(${r.id})">作廢</button>`
                        : '-'}
                </td>
            </tr>
        `;
    }).join('') || `<tr><td colspan="6" class="text-muted py-3">今日尚無管藥退藥紀錄</td></tr>`;
};

window.voidCtrlReturnRecord = async function(txId) {
    if (typeof window.voidTransactionWithAuth === 'function') {
        await window.voidTransactionWithAuth(txId, window.loadTodayCtrlRetList);
    }
};
```[cite: 10]

---

### 3. `js/transfer.js`

```javascript
// js/transfer.js
let transferSelectedDay = 'today'; // 'today' | 'yesterday'
let recentTwoDaysCache = [];
let transferOpActiveIdx = -1;
let transferDrugActiveIdx = -1;
let selectedTransferDrug = null;

window.initTransferModule = function() {
    ensureTransferAlertElement();
    bindTransferOperatorEvents();
    bindTransferDeptEvents();
    bindTransferModeAndKeyboardEvents();
    bindTransferSubmitEvents();
    bindTransferDaySwitchEvents();
    resetTransferModeToBarcode();
    window.applyTransferDefaultDepts?.();
    window.applyTransWorkModeChange?.();
    window.loadRecentTwoDaysTransfers?.();
    focusTransferInitialCursor();
};

function ensureTransferAlertElement() {
    if (document.getElementById('transferDeptAlertBox')) return;
    const inDeptEl = document.getElementById('inDept');
    const host = inDeptEl?.closest('.row') || inDeptEl?.parentElement;
    if (!host) return;
    const box = document.createElement('div');
    box.id = 'transferDeptAlertBox';
    box.className = 'alert alert-warning py-2 px-3 small mt-2 mb-0 hidden';
    box.setAttribute('role', 'alert');
    host.appendChild(box);
}

function getTransferDefaultPair() {
    const station = window.currentUser?.station || document.getElementById('stationSelect')?.value || '門診藥局';
    if (station.includes('藥品管理組')) {
        return { outDept: '藥品管理組', inDept: '藥品管理組' };
    }
    return { outDept: '藥品管理組', inDept: station };
}

function ensureOptionExists(selectEl, value) {
    if (!selectEl || !value) return;
    const exists = Array.from(selectEl.options).some(o => o.value === value);
    if (!exists) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = value;
        selectEl.appendChild(opt);
    }
}

window.applyTransferDefaultDepts = function() {
    const outEl = document.getElementById('outDept');
    const inEl = document.getElementById('inDept');
    const { outDept, inDept } = getTransferDefaultPair();

    ensureOptionExists(outEl, outDept);
    ensureOptionExists(inEl, inDept);

    if (outEl) outEl.value = outDept;
    if (inEl) inEl.value = inDept;

    updateTransferDeptAlert();
};

function updateTransferDeptAlert() {
    const alertBox = document.getElementById('transferDeptAlertBox');
    if (!alertBox) return;

    const outVal = document.getElementById('outDept')?.value || '';
    const inVal = document.getElementById('inDept')?.value || '';
    const { outDept, inDept } = getTransferDefaultPair();

    const warnings = [];
    if (outVal && inVal && outVal === inVal) {
        warnings.push('⛔ 撥出單位與撥入單位不可相同，此筆調撥無法成立。');
    }
    if (outVal !== outDept || inVal !== inDept) {
        warnings.push(`⚠️ 目前選擇與預設值不同（預設撥出：${outDept}、預設撥入：${inDept}），請再次確認。`);
    }

    if (warnings.length) {
        alertBox.innerHTML = warnings.map(w => `<div>${API.escapeHtml(w)}</div>`).join(''); alertBox.classList.remove('hidden'); alertBox.classList.toggle('alert-danger', outVal === inVal); alertBox.classList.toggle('alert-warning', outVal !== inVal); } else { alertBox.innerHTML = ''; alertBox.classList.add('hidden'); } }  function bindTransferDeptEvents() { const outEl = document.getElementById('outDept'); const inEl = document.getElementById('inDept');  if (outEl && outEl.dataset.bound !== '1') { outEl.dataset.bound = '1'; outEl.addEventListener('change', updateTransferDeptAlert); } if (inEl && inEl.dataset.bound !== '1') { inEl.dataset.bound = '1'; inEl.addEventListener('change', updateTransferDeptAlert); } }  function isTransferManualMode() { return Boolean(document.getElementById('modeManual')?.checked); }  function focusTransferDrugInput() { if (isTransferManualMode()) { document.getElementById('drugSearchInput')?.focus(); } else { document.getElementById('barcodeInput')?.focus(); } }  function focusTransferInitialCursor() { if (typeof window.applyCtrlCursorFlow === 'function') { window.applyCtrlCursorFlow('transfer'); return; } setTimeout(() => { if (window.workMode === 'public') { document.getElementById('operatorSearchInput')?.focus(); } else { focusTransferDrugInput(); } }, 50); }  function resetTransferModeToBarcode() { const modeBarcode = document.getElementById('modeBarcode'); const modeManual = document.getElementById('modeManual'); const barcodeSec = document.getElementById('barcodeSection'); const manualSec = document.getElementById('manualSection'); const qtySec = document.getElementById('manualQtySection'); const qtyInput = document.getElementById('manualQtyInput'); const drugSearchInput = document.getElementById('drugSearchInput');  if (modeBarcode) modeBarcode.checked = true; if (modeManual) modeManual.checked = false; barcodeSec?.classList.remove('hidden'); manualSec?.classList.add('hidden'); qtySec?.classList.add('hidden'); if (qtyInput) qtyInput.value = ''; if (drugSearchInput) drugSearchInput.value = ''; selectedTransferDrug = null; window.selectedTransferDrug = null; }  function setTransferOperatorDefault(clearForPublic = false) { const inputEl = document.getElementById('operatorSearchInput'); const displayEl = document.getElementById('operatorNameDisplay'); const listDiv = document.getElementById('operator-autocomplete-list'); if (listDiv) listDiv.innerHTML = ''; transferOpActiveIdx = -1;  if (clearForPublic \vert{}\vert{} window.workMode === 'public') { window.selectedTransferOperator = null; if (inputEl) { inputEl.disabled = false; inputEl.value = ''; } if (displayEl) displayEl.textContent = '請輸入員工編號選擇藥師'; return; }  const myId = window.currentUser?.empId \vert{}\vert{} ''; const myName = window.currentUser?.name \vert{}\vert{} ''; window.selectedTransferOperator = myId ? { empId: myId, name: myName } : null; if (inputEl) { inputEl.disabled = false; inputEl.value = myId ? `${myName} (${myId})` : ''; } if (displayEl) displayEl.textContent = myId ? `目前：${myName} (${myId})` : ''; }  window.applyTransWorkModeChange = function() { setTransferOperatorDefault(window.workMode === 'public'); focusTransferInitialCursor(); };  function selectTransferOperatorItem(user) { if (!user) return; const inputEl = document.getElementById('operatorSearchInput'); const displayEl = document.getElementById('operatorNameDisplay'); const listDiv = document.getElementById('operator-autocomplete-list');  window.selectedTransferOperator = { empId: user.user_id, name: user.name }; if (inputEl) inputEl.value = `${user.name} (${user.user_id})`; if (displayEl) displayEl.textContent = `目前：${user.name} (${user.user_id})`; if (listDiv) listDiv.innerHTML = ''; transferOpActiveIdx = -1;  if (typeof window.notifyCtrlOperatorSelected === 'function') { window.notifyCtrlOperatorSelected('transfer'); } else { focusTransferDrugInput(); } }  function highlightTransferOpItems(listDiv) { const items = Array.from(listDiv.querySelectorAll('.autocomplete-item')); items.forEach((el, idx) => { const active = idx === transferOpActiveIdx; el.classList.toggle('active', active); el.style.backgroundColor = active ? '#e7f1ff' : ''; if (active) el.scrollIntoView({ block: 'nearest' }); }); }  function bindTransferOperatorEvents() { const inputEl = document.getElementById('operatorSearchInput'); const resetBtn = document.getElementById('resetOperatorBtn'); const listDiv = document.getElementById('operator-autocomplete-list'); if (!inputEl \vert{}\vert{} !listDiv) return;  if (resetBtn && resetBtn.dataset.bound !== '1') { resetBtn.dataset.bound = '1'; resetBtn.addEventListener('click', () => { window.selectedTransferOperator = null; inputEl.disabled = false; inputEl.value = ''; const displayEl = document.getElementById('operatorNameDisplay'); if (displayEl) displayEl.textContent = '請輸入員工編號選擇藥師'; listDiv.innerHTML = ''; transferOpActiveIdx = -1; inputEl.focus(); }); }  if (inputEl.dataset.bound !== '1') { inputEl.dataset.bound = '1';  inputEl.addEventListener('input', (e) => { const q = e.target.value.trim().toUpperCase(); listDiv.innerHTML = ''; transferOpActiveIdx = -1; if (!q) return;  const matches = (window.realUserDB \vert{}\vert{} []).filter(u => (u.user_id \vert{}\vert{} '').toUpperCase().includes(q) \vert{}\vert{} (u.name \vert{}\vert{} '').toUpperCase().includes(q) ).slice(0, 15);  if (!matches.length) { listDiv.innerHTML = '<div class="text-muted small p-2">查無符合的藥師</div>'; return; }  matches.forEach((u, idx) => { const div = document.createElement('div'); div.className = 'autocomplete-item p-2 border-bottom'; div.style.cursor = 'pointer'; div.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`; div.addEventListener('click', () => selectTransferOperatorItem(u)); div.addEventListener('mouseenter', () => { transferOpActiveIdx = idx; highlightTransferOpItems(listDiv); }); listDiv.appendChild(div); });  transferOpActiveIdx = 0; highlightTransferOpItems(listDiv); });  inputEl.addEventListener('keydown', (e) => { const items = Array.from(listDiv.querySelectorAll('.autocomplete-item')); if (e.key === 'ArrowDown') { if (items.length) { e.preventDefault(); transferOpActiveIdx = transferOpActiveIdx < 0 ? 0 : (transferOpActiveIdx + 1) \% items.length; highlightTransferOpItems(listDiv); } } else if (e.key === 'ArrowUp') { if (items.length) { e.preventDefault(); transferOpActiveIdx = transferOpActiveIdx <= 0 ? items.length - 1 : transferOpActiveIdx - 1; highlightTransferOpItems(listDiv); } } else if (e.key === 'Enter') { e.preventDefault(); if (items.length) { const targetIdx = transferOpActiveIdx >= 0 ? transferOpActiveIdx : 0; items[targetIdx]?.click(); return; } if (window.selectedTransferOperator?.empId) { if (typeof window.notifyCtrlOperatorSelected === 'function') { window.notifyCtrlOperatorSelected('transfer'); } else { focusTransferDrugInput(); } } } });  document.addEventListener('click', (e) => { if (e.target !== inputEl && !listDiv.contains(e.target)) { listDiv.innerHTML = ''; transferOpActiveIdx = -1; } }); } }  function selectTransferDrugItem(drug) { if (!drug) return; selectedTransferDrug = drug; window.selectedTransferDrug = drug;  const searchInput = document.getElementById('drugSearchInput'); const listDiv = document.getElementById('autocomplete-list'); const qtySection = document.getElementById('manualQtySection'); const selectedLabel = document.getElementById('manualSelectedDrug'); const qtyInput = document.getElementById('manualQtyInput');  if (searchInput) searchInput.value = `${drug.inv_code} - ${drug.drug_name}`; if (listDiv) listDiv.innerHTML = ''; transferDrugActiveIdx = -1;  if (selectedLabel) { selectedLabel.textContent = `${drug.inv_code} (${drug.price_code \vert{}\vert{} ''}) -${drug.drug_name}`;
    }
    if (qtySection) qtySection.classList.remove('hidden');
    if (qtyInput) {
        qtyInput.value = '';
        setTimeout(() => qtyInput.focus(), 30);
    }
}

function highlightTransferDrugItems(listDiv) {
    const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
    items.forEach((el, idx) => {
        const active = idx === transferDrugActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#e7f1ff' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function bindTransferModeAndKeyboardEvents() {
    const modeBarcode = document.getElementById('modeBarcode');
    const modeManual = document.getElementById('modeManual');
    const barcodeSec = document.getElementById('barcodeSection');
    const manualSec = document.getElementById('manualSection');
    const searchInput = document.getElementById('drugSearchInput');
    const listDiv = document.getElementById('autocomplete-list');

    const syncModeView = () => {
        const manual = isTransferManualMode();
        barcodeSec?.classList.toggle('hidden', manual);
        manualSec?.classList.toggle('hidden', !manual);
        if (manual) {
            setTimeout(() => searchInput?.focus(), 30);
        } else {
            setTimeout(() => document.getElementById('barcodeInput')?.focus(), 30);
        }
    };

    if (modeBarcode && modeBarcode.dataset.bound !== '1') {
        modeBarcode.dataset.bound = '1';
        modeBarcode.addEventListener('change', syncModeView);
    }
    if (modeManual && modeManual.dataset.bound !== '1') {
        modeManual.dataset.bound = '1';
        modeManual.addEventListener('change', syncModeView);
    }

    if (searchInput && listDiv && searchInput.dataset.bound !== '1') {
        searchInput.dataset.bound = '1';

        searchInput.addEventListener('input', (e) => {
            const val = e.target.value.trim().toUpperCase();
            listDiv.innerHTML = '';
            transferDrugActiveIdx = -1;
            if (!val) return;

            const matches = (window.realDrugDB || []).filter(d =>
                (d.price_code || '').toUpperCase().includes(val) ||
                (d.inv_code || '').toUpperCase().includes(val) ||
                (d.drug_name || '').toUpperCase().includes(val)
            ).slice(0, 15);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small p-2">查無符合藥品</div>';
                return;
            }

            matches.forEach((d, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code || '')}) - ${API.escapeHtml(d.drug_name)}`; div.addEventListener('click', () => selectTransferDrugItem(d)); div.addEventListener('mouseenter', () => { transferDrugActiveIdx = idx; highlightTransferDrugItems(listDiv); }); listDiv.appendChild(div); });  transferDrugActiveIdx = 0; highlightTransferDrugItems(listDiv); });  searchInput.addEventListener('keydown', (e) => { const items = Array.from(listDiv.querySelectorAll('.autocomplete-item')); if (e.key === 'ArrowDown') { if (items.length) { e.preventDefault(); transferDrugActiveIdx = transferDrugActiveIdx < 0 ? 0 : (transferDrugActiveIdx + 1) \% items.length; highlightTransferDrugItems(listDiv); } } else if (e.key === 'ArrowUp') { if (items.length) { e.preventDefault(); transferDrugActiveIdx = transferDrugActiveIdx <= 0 ? items.length - 1 : transferDrugActiveIdx - 1; highlightTransferDrugItems(listDiv); } } else if (e.key === 'Enter') { if (items.length) { e.preventDefault(); const targetIdx = transferDrugActiveIdx >= 0 ? transferDrugActiveIdx : 0; items[targetIdx]?.click(); } } });  document.addEventListener('click', (e) => { if (e.target !== searchInput && !listDiv.contains(e.target)) { listDiv.innerHTML = ''; transferDrugActiveIdx = -1; } }); } }  function resolveDrugFromBarcode(rawCode) { const clean = (rawCode \vert{}\vert{} '').trim().toUpperCase(); if (!clean) return { drug: null, qty: 1 };  const bcMatch = (window.allCtrlBarcodesDB \vert{}\vert{} []).find( b => (b.barcode \vert{}\vert{} '').trim().toUpperCase() === clean ); if (bcMatch) { const byInv = (window.realDrugDB \vert{}\vert{} []).find( d => (d.inv_code \vert{}\vert{} '').toUpperCase() === (bcMatch.inv_code \vert{}\vert{} '').toUpperCase() ); if (byInv) return { drug: byInv, qty: 1 }; }  const tokens = clean.split(/[;\vert{},\s]+/).map(t => t.trim()).filter(Boolean); const candidates = tokens.length ? tokens : [clean];  for (const tok of candidates) { const exact = (window.realDrugDB \vert{}\vert{} []).find( d => (d.price_code \vert{}\vert{} '').trim().toUpperCase() === tok \vert{}\vert{} (d.inv_code \vert{}\vert{} '').trim().toUpperCase() === tok ); if (exact) { const parsedQty = tokens.length >= 4 ? parseInt(tokens[3], 10) : NaN; return { drug: exact, qty: !isNaN(parsedQty) && parsedQty > 0 ? parsedQty : 1 }; } }  const first = candidates[0]; const prefix6 = first.length >= 6 ? first.substring(0, 6) : first; const prefixMatch = (window.realDrugDB \vert{}\vert{} []).find( d => (d.price_code \vert{}\vert{} '').trim().toUpperCase() === prefix6 \vert{}\vert{} (d.inv_code \vert{}\vert{} '').trim().toUpperCase() === first ); if (prefixMatch) { return { drug: prefixMatch, qty: 1 }; }  return { drug: null, qty: 1 }; }  async function submitTransferLog({ drug, quantity, inputMode, rawBarcode }) { const outDept = document.getElementById('outDept')?.value \vert{}\vert{} ''; const inDept = document.getElementById('inDept')?.value \vert{}\vert{} ''; const op = window.selectedTransferOperator \vert{}\vert{} ( window.workMode !== 'public' && window.currentUser?.empId ? { empId: window.currentUser.empId, name: window.currentUser.name } : null );  if (!op \vert{}\vert{} !op.empId) { await Swal.fire('請先選擇操作藥師', '請輸入員編或姓名選擇操作藥師', 'warning'); document.getElementById('operatorSearchInput')?.focus(); return; } if (!outDept \vert{}\vert{} !inDept) { await Swal.fire('請選擇單位', '撥出與撥入單位皆為必填', 'warning'); return; } if (outDept === inDept) { await Swal.fire('無法成立', '撥出單位與撥入單位相同，請重新選擇', 'error'); return; } const qtyNum = parseInt(quantity, 10); if (!drug \vert{}\vert{} isNaN(qtyNum) \vert{}\vert{} qtyNum <= 0) { await Swal.fire('資料不完整', '請確認藥品與大於 0 的數量', 'warning'); return; }  const isCtrl = (window.ctrlDrugDB \vert{}\vert{} []).some( c => (c.inv_code \vert{}\vert{} '').toUpperCase() === (drug.inv_code \vert{}\vert{} '').toUpperCase() \vert{}\vert{} (c.price_code && (c.price_code \vert{}\vert{} '').toUpperCase() === (drug.price_code \vert{}\vert{} '').toUpperCase()) );  await API.post("createTransaction", { record_category: "調撥", station: window.currentUser?.station \vert{}\vert{} document.getElementById('stationSelect')?.value \vert{}\vert{} "門診藥局", action_type: "一般調撥", out_dept: outDept, in_dept: inDept, is_ctrl: isCtrl ? 1 : 0, price_code: drug.price_code \vert{}\vert{} "", inv_code: drug.inv_code \vert{}\vert{} "", drug_name: drug.drug_name \vert{}\vert{} "", quantity: qtyNum, input_mode: inputMode, raw_barcode: rawBarcode \vert{}\vert{} "", operator_id: op.empId, operator_name: op.name, remark: (document.getElementById('remarkInput')?.value \vert{}\vert{} "").trim() });  await window.onTransferSubmittedSuccess?.(); }  function bindTransferSubmitEvents() { const barcodeInput = document.getElementById('barcodeInput'); if (barcodeInput && barcodeInput.dataset.bound !== '1') { barcodeInput.dataset.bound = '1'; barcodeInput.addEventListener('keydown', async (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const raw = barcodeInput.value.trim(); if (!raw) return;  const { drug, qty } = resolveDrugFromBarcode(raw); if (!drug) { await Swal.fire('查無此藥品', `條碼「${API.escapeHtml(raw)}」在藥品主檔中找不到對應品項`, 'warning');
                barcodeInput.select();
                return;
            }

            try {
                await submitTransferLog({ drug, quantity: qty, inputMode: "條碼", rawBarcode: raw });
            } catch (err) {
                await Swal.fire('寫入失敗', err.message, 'error');
            }
        });
    }

    const qtyInput = document.getElementById('manualQtyInput');
    if (qtyInput && qtyInput.dataset.bound !== '1') {
        qtyInput.dataset.bound = '1';
        qtyInput.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const drug = selectedTransferDrug || window.selectedTransferDrug;
            if (!drug) {
                await Swal.fire('請先選擇藥品', '請先搜尋並選擇藥品', 'warning');
                document.getElementById('drugSearchInput')?.focus();
                return;
            }
            const qty = parseInt(qtyInput.value, 10);
            if (isNaN(qty) || qty <= 0) {
                await Swal.fire('數量錯誤', '請輸入大於 0 的數量', 'warning');
                qtyInput.focus();
                return;
            }

            try {
                await submitTransferLog({ drug, quantity: qty, inputMode: "手動", rawBarcode: "" });
            } catch (err) {
                await Swal.fire('寫入失敗', err.message, 'error');
            }
        });
    }
}

window.onTransferSubmittedSuccess = async function() {
    window.applyTransferDefaultDepts?.();
    resetTransferModeToBarcode();

    const isPublic = window.workMode === 'public';
    setTransferOperatorDefault(isPublic);

    const remarkEl = document.getElementById('remarkInput');
    const barcodeEl = document.getElementById('barcodeInput');
    if (remarkEl) remarkEl.value = '';
    if (barcodeEl) barcodeEl.value = '';

    await window.loadRecentTwoDaysTransfers?.();

    if (typeof window.notifyCtrlTxCompleted === 'function') {
        window.notifyCtrlTxCompleted('transfer');
    } else {
        setTimeout(() => {
            if (isPublic) {
                document.getElementById('operatorSearchInput')?.focus();
            } else {
                document.getElementById('barcodeInput')?.focus();
            }
        }, 60);
    }
};

function getTaipeiDateStr(offsetDays = 0) {
    const d = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
    return d.toISOString().split('T')[0];
}

function toTaipeiDateTimeStr(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}T/.test(str) || str.endsWith('Z')) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) {
            return new Date(d.getTime() + 8 * 3600 * 1000)
                .toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        }
    }
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
        const d = new Date(str.replace(' ', 'T') + 'Z');
        if (!isNaN(d.getTime())) {
            return new Date(d.getTime() + 8 * 3600 * 1000)
                .toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        }
    }
    return str;
}

function updateTransferDayLabels() {
    const todayStr = getTaipeiDateStr(0);
    const yesterdayStr = getTaipeiDateStr(-1);
    const targetDate = transferSelectedDay === 'yesterday' ? yesterdayStr : todayStr;

    const todayBtn = document.getElementById('transDayTodayBtn');
    const yesterdayBtn = document.getElementById('transDayYesterdayBtn');
    const badge = document.getElementById('transDayDateBadge');

    if (todayBtn) todayBtn.textContent = `今日 (${todayStr})`; if (yesterdayBtn) yesterdayBtn.textContent = `昨日 (${yesterdayStr})`;
    if (badge) badge.textContent = targetDate;
}

function bindTransferDaySwitchEvents() {
    updateTransferDayLabels();
    const todayBtn = document.getElementById('transDayTodayBtn');
    const yesterdayBtn = document.getElementById('transDayYesterdayBtn');

    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', async () => {
            transferSelectedDay = 'today';
            todayBtn.classList.add('btn-primary', 'active');
            todayBtn.classList.remove('btn-outline-primary');
            yesterdayBtn?.classList.remove('btn-primary', 'active');
            yesterdayBtn?.classList.add('btn-outline-primary');
            updateTransferDayLabels();
            await window.loadRecentTwoDaysTransfers?.();
        });
    }

    if (yesterdayBtn && yesterdayBtn.dataset.bound !== '1') {
        yesterdayBtn.dataset.bound = '1';
        yesterdayBtn.addEventListener('click', async () => {
            transferSelectedDay = 'yesterday';
            yesterdayBtn.classList.add('btn-primary', 'active');
            yesterdayBtn.classList.remove('btn-outline-primary');
            todayBtn?.classList.remove('btn-primary', 'active');
            todayBtn?.classList.add('btn-outline-primary');
            updateTransferDayLabels();
            await window.loadRecentTwoDaysTransfers?.();
        });
    }
}

window.loadRecentTwoDaysTransfers = async function() {
    updateTransferDayLabels();
    const tbody = document.getElementById('recentTwoDaysTransferBody');
    if (!tbody) return;

    const todayStr = getTaipeiDateStr(0);
    const yesterdayStr = getTaipeiDateStr(-1);
    const targetDate = transferSelectedDay === 'yesterday' ? yesterdayStr : todayStr;

    try {
        const rows = await API.get("getTransactions", {
            startDate: yesterdayStr,
            endDate: todayStr,
            category: "調撥"
        });
        recentTwoDaysCache = Array.isArray(rows) ? rows : [];

        const dayRows = recentTwoDaysCache.filter(r =>
            toTaipeiDateTimeStr(r.created_at).startsWith(targetDate)
        );

        tbody.innerHTML = dayRows.map(r => {
            const isVoid = r.record_status === '已作廢';
            const taipeiDt = toTaipeiDateTimeStr(r.created_at);
            const timePart = taipeiDt.split(' ')[1] || taipeiDt;
            return `
                <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                    <td class="font-monospace" title="${API.escapeHtml(taipeiDt)}">${API.escapeHtml(timePart)}</td>
                    <td>${API.escapeHtml(r.out_dept \vert{}\vert{} '-')} →${API.escapeHtml(r.in_dept || '-')}</td>
                    <td class="text-start">
                        <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                        <div>${API.escapeHtml(r.drug_name || '')}</div>
                    </td>
                    <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                    <td>
                        <span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    </td>
                    <td>
                        ${!isVoid && !r.sap_status
                            ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidRecentTransferRecord(${r.id})">作廢</button>`
                            : (r.sap_status ? `<span class="badge bg-info text-dark">${API.escapeHtml(r.sap_status)}</span>` : '-')}
                    </td>
                </tr>
            `;
        }).join('') || `<tr><td colspan="6" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無調撥紀錄</td></tr>`;
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-danger py-3">載入失敗：${API.escapeHtml(err.message
