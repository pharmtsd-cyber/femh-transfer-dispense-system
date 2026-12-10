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
        alertBox.innerHTML = warnings.map(w => `<div>${API.escapeHtml(w)}</div>`).join('');
        alertBox.classList.remove('hidden');
        alertBox.classList.toggle('alert-danger', outVal === inVal);
        alertBox.classList.toggle('alert-warning', outVal !== inVal);
    } else {
        alertBox.innerHTML = '';
        alertBox.classList.add('hidden');
    }
}

function bindTransferDeptEvents() {
    const outEl = document.getElementById('outDept');
    const inEl = document.getElementById('inDept');

    if (outEl && outEl.dataset.bound !== '1') {
        outEl.dataset.bound = '1';
        outEl.addEventListener('change', updateTransferDeptAlert);
    }
    if (inEl && inEl.dataset.bound !== '1') {
        inEl.dataset.bound = '1';
        inEl.addEventListener('change', updateTransferDeptAlert);
    }
}

function isTransferManualMode() {
    return Boolean(document.getElementById('modeManual')?.checked);
}

function focusTransferDrugInput() {
    if (isTransferManualMode()) {
        document.getElementById('drugSearchInput')?.focus();
    } else {
        document.getElementById('barcodeInput')?.focus();
    }
}

function focusTransferInitialCursor() {
    if (typeof window.applyCtrlCursorFlow === 'function') {
        window.applyCtrlCursorFlow('transfer');
        return;
    }
    setTimeout(() => {
        if (window.workMode === 'public') {
            document.getElementById('operatorSearchInput')?.focus();
        } else {
            focusTransferDrugInput();
        }
    }, 50);
}

function resetTransferModeToBarcode() {
    const modeBarcode = document.getElementById('modeBarcode');
    const modeManual = document.getElementById('modeManual');
    const barcodeSec = document.getElementById('barcodeSection');
    const manualSec = document.getElementById('manualSection');
    const qtySec = document.getElementById('manualQtySection');
    const qtyInput = document.getElementById('manualQtyInput');
    const drugSearchInput = document.getElementById('drugSearchInput');

    if (modeBarcode) modeBarcode.checked = true;
    if (modeManual) modeManual.checked = false;
    barcodeSec?.classList.remove('hidden');
    manualSec?.classList.add('hidden');
    qtySec?.classList.add('hidden');
    if (qtyInput) qtyInput.value = '';
    if (drugSearchInput) drugSearchInput.value = '';
    selectedTransferDrug = null;
    window.selectedTransferDrug = null;
}

function setTransferOperatorDefault(clearForPublic = false) {
    const inputEl = document.getElementById('operatorSearchInput');
    const displayEl = document.getElementById('operatorNameDisplay');
    const listDiv = document.getElementById('operator-autocomplete-list');
    if (listDiv) listDiv.innerHTML = '';
    transferOpActiveIdx = -1;

    if (clearForPublic || window.workMode === 'public') {
        window.selectedTransferOperator = null;
        if (inputEl) {
            inputEl.disabled = false;
            inputEl.value = '';
        }
        if (displayEl) displayEl.textContent = '請輸入員工編號選擇藥師';
        return;
    }

    const myId = window.currentUser?.empId || '';
    const myName = window.currentUser?.name || '';
    window.selectedTransferOperator = myId ? { empId: myId, name: myName } : null;
    if (inputEl) {
        inputEl.disabled = false;
        inputEl.value = myId ? `${myName} (${myId})` : '';
    }
    if (displayEl) displayEl.textContent = myId ? `目前：${myName} (${myId})` : '';
}

window.applyTransWorkModeChange = function() {
    setTransferOperatorDefault(window.workMode === 'public');
    focusTransferInitialCursor();
};

function selectTransferOperatorItem(user) {
    if (!user) return;
    const inputEl = document.getElementById('operatorSearchInput');
    const displayEl = document.getElementById('operatorNameDisplay');
    const listDiv = document.getElementById('operator-autocomplete-list');

    window.selectedTransferOperator = { empId: user.user_id, name: user.name };
    if (inputEl) inputEl.value = `${user.name} (${user.user_id})`;
    if (displayEl) displayEl.textContent = `目前：${user.name} (${user.user_id})`;
    if (listDiv) listDiv.innerHTML = '';
    transferOpActiveIdx = -1;

    if (typeof window.notifyCtrlOperatorSelected === 'function') {
        window.notifyCtrlOperatorSelected('transfer');
    } else {
        focusTransferDrugInput();
    }
}

function highlightTransferOpItems(listDiv) {
    const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
    items.forEach((el, idx) => {
        const active = idx === transferOpActiveIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#e7f1ff' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function bindTransferOperatorEvents() {
    const inputEl = document.getElementById('operatorSearchInput');
    const resetBtn = document.getElementById('resetOperatorBtn');
    const listDiv = document.getElementById('operator-autocomplete-list');
    if (!inputEl || !listDiv) return;

    if (resetBtn && resetBtn.dataset.bound !== '1') {
        resetBtn.dataset.bound = '1';
        resetBtn.addEventListener('click', () => {
            window.selectedTransferOperator = null;
            inputEl.disabled = false;
            inputEl.value = '';
            const displayEl = document.getElementById('operatorNameDisplay');
            if (displayEl) displayEl.textContent = '請輸入員工編號選擇藥師';
            listDiv.innerHTML = '';
            transferOpActiveIdx = -1;
            inputEl.focus();
        });
    }

    if (inputEl.dataset.bound !== '1') {
        inputEl.dataset.bound = '1';

        inputEl.addEventListener('input', (e) => {
            const q = e.target.value.trim().toUpperCase();
            listDiv.innerHTML = '';
            transferOpActiveIdx = -1;
            if (!q) return;

            const matches = (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) ||
                (u.name || '').toUpperCase().includes(q)
            ).slice(0, 15);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small p-2">查無符合的藥師</div>';
                return;
            }

            matches.forEach((u, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`;
                div.addEventListener('click', () => selectTransferOperatorItem(u));
                div.addEventListener('mouseenter', () => {
                    transferOpActiveIdx = idx;
                    highlightTransferOpItems(listDiv);
                });
                listDiv.appendChild(div);
            });

            transferOpActiveIdx = 0;
            highlightTransferOpItems(listDiv);
        });

        inputEl.addEventListener('keydown', (e) => {
            const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
            if (e.key === 'ArrowDown') {
                if (items.length) {
                    e.preventDefault();
                    transferOpActiveIdx = transferOpActiveIdx < 0 ? 0 : (transferOpActiveIdx + 1) % items.length;
                    highlightTransferOpItems(listDiv);
                }
            } else if (e.key === 'ArrowUp') {
                if (items.length) {
                    e.preventDefault();
                    transferOpActiveIdx = transferOpActiveIdx <= 0 ? items.length - 1 : transferOpActiveIdx - 1;
                    highlightTransferOpItems(listDiv);
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (items.length) {
                    const targetIdx = transferOpActiveIdx >= 0 ? transferOpActiveIdx : 0;
                    items[targetIdx]?.click();
                    return;
                }
                if (window.selectedTransferOperator?.empId) {
                    if (typeof window.notifyCtrlOperatorSelected === 'function') {
                        window.notifyCtrlOperatorSelected('transfer');
                    } else {
                        focusTransferDrugInput();
                    }
                }
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== inputEl && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
                transferOpActiveIdx = -1;
            }
        });
    }
}

function selectTransferDrugItem(drug) {
    if (!drug) return;
    selectedTransferDrug = drug;
    window.selectedTransferDrug = drug;

    const searchInput = document.getElementById('drugSearchInput');
    const listDiv = document.getElementById('autocomplete-list');
    const qtySection = document.getElementById('manualQtySection');
    const selectedLabel = document.getElementById('manualSelectedDrug');
    const qtyInput = document.getElementById('manualQtyInput');

    if (searchInput) searchInput.value = `${drug.inv_code} - ${drug.drug_name}`;
    if (listDiv) listDiv.innerHTML = '';
    transferDrugActiveIdx = -1;

    if (selectedLabel) {
        selectedLabel.textContent = `${drug.inv_code} (${drug.price_code || ''}) - ${drug.drug_name}`;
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
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code || '')}) - ${API.escapeHtml(d.drug_name)}`;
                div.addEventListener('click', () => selectTransferDrugItem(d));
                div.addEventListener('mouseenter', () => {
                    transferDrugActiveIdx = idx;
                    highlightTransferDrugItems(listDiv);
                });
                listDiv.appendChild(div);
            });

            transferDrugActiveIdx = 0;
            highlightTransferDrugItems(listDiv);
        });

        searchInput.addEventListener('keydown', (e) => {
            const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
            if (e.key === 'ArrowDown') {
                if (items.length) {
                    e.preventDefault();
                    e.stopPropagation();
                    transferDrugActiveIdx = transferDrugActiveIdx < 0 ? 0 : (transferDrugActiveIdx + 1) % items.length;
                    highlightTransferDrugItems(listDiv);
                }
            } else if (e.key === 'ArrowUp') {
                if (items.length) {
                    e.preventDefault();
                    e.stopPropagation();
                    transferDrugActiveIdx = transferDrugActiveIdx <= 0 ? items.length - 1 : transferDrugActiveIdx - 1;
                    highlightTransferDrugItems(listDiv);
                }
            } else if (e.key === 'Enter') {
                if (items.length) {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetIdx = transferDrugActiveIdx >= 0 ? transferDrugActiveIdx : 0;
                    items[targetIdx]?.click();
                }
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== searchInput && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
                transferDrugActiveIdx = -1;
            }
        });
    }
}

function resolveDrugFromBarcode(rawCode) {
    const clean = (rawCode || '').trim().toUpperCase();
    if (!clean) return { drug: null, qty: 1 };

    const bcMatch = (window.allCtrlBarcodesDB || []).find(
        b => (b.barcode || '').trim().toUpperCase() === clean
    );
    if (bcMatch) {
        const byInv = (window.realDrugDB || []).find(
            d => (d.inv_code || '').toUpperCase() === (bcMatch.inv_code || '').toUpperCase()
        );
        if (byInv) return { drug: byInv, qty: 1 };
    }

    const tokens = clean.split(/[;|,\s]+/).map(t => t.trim()).filter(Boolean);
    const candidates = tokens.length ? tokens : [clean];

    for (const tok of candidates) {
        const exact = (window.realDrugDB || []).find(
            d => (d.price_code || '').trim().toUpperCase() === tok ||
                 (d.inv_code || '').trim().toUpperCase() === tok
        );
        if (exact) {
            const parsedQty = tokens.length >= 4 ? parseInt(tokens[3], 10) : NaN;
            return {
                drug: exact,
                qty: !isNaN(parsedQty) && parsedQty > 0 ? parsedQty : 1
            };
        }
    }

    const first = candidates[0];
    const prefix6 = first.length >= 6 ? first.substring(0, 6) : first;
    const prefixMatch = (window.realDrugDB || []).find(
        d => (d.price_code || '').trim().toUpperCase() === prefix6 ||
             (d.inv_code || '').trim().toUpperCase() === first
    );
    if (prefixMatch) {
        return { drug: prefixMatch, qty: 1 };
    }

    return { drug: null, qty: 1 };
}

async function submitTransferLog({ drug, quantity, inputMode, rawBarcode }) {
    const outDept = document.getElementById('outDept')?.value || '';
    const inDept = document.getElementById('inDept')?.value || '';
    const op = window.selectedTransferOperator || (
        window.workMode !== 'public' && window.currentUser?.empId
            ? { empId: window.currentUser.empId, name: window.currentUser.name }
            : null
    );

    if (!op || !op.empId) {
        await Swal.fire('請先選擇操作藥師', '請輸入員編或姓名選擇操作藥師', 'warning');
        document.getElementById('operatorSearchInput')?.focus();
        return;
    }
    if (!outDept || !inDept) {
        await Swal.fire('請選擇單位', '撥出與撥入單位皆為必填', 'warning');
        return;
    }
    if (outDept === inDept) {
        await Swal.fire('無法成立', '撥出單位與撥入單位相同，請重新選擇', 'error');
        return;
    }
    const qtyNum = parseInt(quantity, 10);
    if (!drug || isNaN(qtyNum) || qtyNum <= 0) {
        await Swal.fire('資料不完整', '請確認藥品與大於 0 的數量', 'warning');
        return;
    }

    const isCtrl = (window.ctrlDrugDB || []).some(
        c => (c.inv_code || '').toUpperCase() === (drug.inv_code || '').toUpperCase() ||
             (c.price_code && (c.price_code || '').toUpperCase() === (drug.price_code || '').toUpperCase())
    );

    await API.post("createTransaction", {
        record_category: "調撥",
        station: window.currentUser?.station || document.getElementById('stationSelect')?.value || "門診藥局",
        action_type: "一般調撥",
        out_dept: outDept,
        in_dept: inDept,
        is_ctrl: isCtrl ? 1 : 0,
        price_code: drug.price_code || "",
        inv_code: drug.inv_code || "",
        drug_name: drug.drug_name || "",
        quantity: qtyNum,
        input_mode: inputMode,
        raw_barcode: rawBarcode || "",
        operator_id: op.empId,
        operator_name: op.name,
        remark: (document.getElementById('remarkInput')?.value || "").trim()
    });

    await window.onTransferSubmittedSuccess?.();
}

function bindTransferSubmitEvents() {
    const barcodeInput = document.getElementById('barcodeInput');
    if (barcodeInput && barcodeInput.dataset.bound !== '1') {
        barcodeInput.dataset.bound = '1';
        barcodeInput.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const raw = barcodeInput.value.trim();
            if (!raw) return;

            const { drug, qty } = resolveDrugFromBarcode(raw);
            if (!drug) {
                await Swal.fire('查無此藥品', `條碼「${API.escapeHtml(raw)}」在藥品主檔中找不到對應品項`, 'warning');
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

    if (todayBtn) todayBtn.textContent = `今日 (${todayStr})`;
    if (yesterdayBtn) yesterdayBtn.textContent = `昨日 (${yesterdayStr})`;
    if (badge) badge.textContent = targetDate;
}

function matchesTransferFilter(r) {
    const q = (document.getElementById('transFilterInput')?.value || '').trim().toUpperCase();
    if (!q) return true;
    const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.operator_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.record_status || ''}`.toUpperCase();
    return hay.includes(q);
}

function renderTransferActionCell(r, handlerJs) {
    if (typeof window.renderVoidOrDetailActionBtn === 'function') {
        return window.renderVoidOrDetailActionBtn(r, handlerJs, 'btn-outline-danger');
    }
    const isVoid = r?.record_status === '已作廢';
    if (isVoid) {
        return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(toTaipeiDateTimeStr(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`;
    }
    if (!r?.sap_status) {
        return `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="${handlerJs}">作廢</button>`;
    }
    return `<span class="badge bg-info text-dark">${API.escapeHtml(r.sap_status)}</span>`;
}

function bindTransferDaySwitchEvents() {
    updateTransferDayLabels();
    const todayBtn = document.getElementById('transDayTodayBtn');
    const yesterdayBtn = document.getElementById('transDayYesterdayBtn');
    const filterEl = document.getElementById('transFilterInput');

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

    if (filterEl && filterEl.dataset.bound !== '1') {
        filterEl.dataset.bound = '1';
        filterEl.addEventListener('input', () => {
            window.loadRecentTwoDaysTransfers?.();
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
    const loginStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

    try {
        const rows = await API.get("getTransactions", {
            startDate: yesterdayStr,
            endDate: todayStr,
            category: "調撥"
        });
        recentTwoDaysCache = Array.isArray(rows) ? rows : [];

        const dayRows = recentTwoDaysCache
            .filter(r => toTaipeiDateTimeStr(r.created_at).startsWith(targetDate))
            .filter(r => {
                if (!loginStation) return true;
                const outD = String(r.out_dept || '').trim();
                const inD = String(r.in_dept || '').trim();
                return outD === loginStation || inD === loginStation;
            })
            .filter(matchesTransferFilter);

        tbody.innerHTML = dayRows.map(r => {
            const isVoid = r.record_status === '已作廢';
            const taipeiDt = toTaipeiDateTimeStr(r.created_at);
            const timePart = taipeiDt.split(' ')[1] || taipeiDt;
            const actHtml = renderTransferActionCell(r, `voidRecentTransferRecord(${r.id})`);
            const balText = isVoid
                ? '-'
                : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                    ? String(r.balance_after)
                    : '-');

            return `
                <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                    <td class="font-monospace" title="${API.escapeHtml(taipeiDt)}">${API.escapeHtml(timePart)}</td>
                    <td>${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</td>
                    <td class="text-start">
                        <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                        <div>${API.escapeHtml(r.drug_name || '')}</div>
                    </td>
                    <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                    <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                    <td>${API.escapeHtml(r.operator_name || '-')}</td>
                    <td>
                        <span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    </td>
                    <td>${actHtml}</td>
                </tr>
            `;
        }).join('') || `<tr><td colspan="8" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無調撥紀錄</td></tr>`;
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-danger py-3">載入失敗：${API.escapeHtml(err.message)}</td></tr>`;
    }
};

window.voidRecentTransferRecord = async function(txId) {
    if (typeof window.voidTransactionWithAuth === 'function') {
        await window.voidTransactionWithAuth(txId, () => window.loadRecentTwoDaysTransfers?.());
    }
};
