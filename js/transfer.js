// js/transfer.js
let transferSelectedDay = 'today'; // 'today' | 'yesterday'
let recentTwoDaysCache = [];

window.initTransferModule = function() {
    initTransferOperator();
    ensureTransferAlertElement();
    bindTransferDeptEvents();
    bindTransferDaySwitchEvents();
    window.applyTransferDefaultDepts?.();
    window.loadRecentTwoDaysTransfers?.();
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
    const isDrugMgmt = station.includes('藥品管理組');
    if (isDrugMgmt) {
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

    const submitBtn = document.getElementById('submitTransferBtn');
    if (submitBtn && submitBtn.dataset.bound !== '1') {
        submitBtn.dataset.bound = '1';
        submitBtn.addEventListener('click', async (e) => {
            const outVal = document.getElementById('outDept')?.value || '';
            const inVal = document.getElementById('inDept')?.value || '';
            if (outVal && inVal && outVal === inVal) {
                e.preventDefault();
                e.stopImmediatePropagation();
                await Swal.fire('無法成立', '撥出單位與撥入單位相同，請重新選擇。', 'error');
            }
        }, true);
    }
}

// 供調撥送出成功後呼叫：重設撥出/撥入為預設值並刷新近兩日紀錄
window.onTransferSubmittedSuccess = async function() {
    setTransferOperatorToDefault();
    window.applyTransferDefaultDepts?.();
    await window.loadRecentTwoDaysTransfers?.();
};

function getTaipeiDateStr(offsetDays = 0) {
    const d = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
    return d.toISOString().split('T')[0];
}

function bindTransferDaySwitchEvents() {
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
            await window.loadRecentTwoDaysTransfers?.();
        });
    }
}

window.loadRecentTwoDaysTransfers = async function() {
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

        const dayRows = recentTwoDaysCache.filter(r => {
            const created = String(r.created_at || '');
            return created.startsWith(targetDate);
        });

        tbody.innerHTML = dayRows.map(r => {
            const isVoid = r.record_status === '已作廢';
            const timePart = String(r.created_at || '').split(' ')[1] || String(r.created_at || '');
            return `
                <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                    <td class="font-monospace">${API.escapeHtml(timePart)}</td>
                    <td>${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</td>
                    <td class="text-start">
                        <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                        <div>${API.escapeHtml(r.drug_name || '')}</div>
                    </td>
                    <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                    <td>
                        <span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    </td>
                    <td>
                        ${!isVoid ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidRecentTransferRecord(${r.id})">作廢</button>` : '-'}
                    </td>
                </tr>
            `;
        }).join('') || `<tr><td colspan="6" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}尚無調撥紀錄</td></tr>`;
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-danger py-3">載入失敗：${API.escapeHtml(err.message)}</td></tr>`;
    }
};

window.voidRecentTransferRecord = async function(txId) {
    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認作廢此筆調撥紀錄？',
        input: 'text',
        inputLabel: '請輸入作廢原因（作廢後僅留檔不刪除）',
        inputPlaceholder: '例如：單位選錯、數量輸入錯誤',
        showCancelButton: true,
        confirmButtonText: '確認作廢',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545',
        inputValidator: (v) => (!v || !v.trim()) ? '請填寫作廢原因' : null
    });

    if (!ask.isConfirmed || !ask.value) return;

    try {
        await API.post("updateTransactionStatus", {
            id: txId,
            mode: "void",
            reason: ask.value.trim(),
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await window.loadRecentTwoDaysTransfers?.();
        await Swal.fire({ icon: 'success', title: '已作廢留檔', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('作廢失敗', err.message, 'error');
    }
};

function initTransferOperator() {
    bindTransferOperatorEvents();
    window.applyTransWorkModeChange();
}

function setTransferOperatorToDefault() {
    const inputEl = document.getElementById('operatorSearchInput');
    const displayEl = document.getElementById('operatorNameDisplay');
    const myName = window.currentUser?.name || '';
    const myId = window.currentUser?.empId || '';

    window.selectedTransferOperator = myId ? { empId: myId, name: myName } : null;
    if (inputEl) inputEl.value = myId ? `${myName} (${myId})` : '';
    if (displayEl) displayEl.textContent = myId ? `目前：${myName} (${myId})` : '';
}

window.applyTransWorkModeChange = function() {
    const inputEl = document.getElementById('operatorSearchInput');
    const resetBtn = document.getElementById('resetOperatorBtn');
    const listDiv = document.getElementById('operator-autocomplete-list');

    setTransferOperatorToDefault();

    const isPublic = window.workMode === 'public';
    if (inputEl) inputEl.disabled = !isPublic;
    if (resetBtn) resetBtn.disabled = !isPublic;
    if (!isPublic && listDiv) listDiv.innerHTML = '';
};

function bindTransferOperatorEvents() {
    const inputEl = document.getElementById('operatorSearchInput');
    const resetBtn = document.getElementById('resetOperatorBtn');
    const listDiv = document.getElementById('operator-autocomplete-list');
    const displayEl = document.getElementById('operatorNameDisplay');

    if (resetBtn && resetBtn.dataset.bound !== '1') {
        resetBtn.dataset.bound = '1';
        resetBtn.addEventListener('click', () => {
            setTransferOperatorToDefault();
            if (listDiv) listDiv.innerHTML = '';
        });
    }

    if (inputEl && listDiv && inputEl.dataset.bound !== '1') {
        inputEl.dataset.bound = '1';
        inputEl.addEventListener('input', (e) => {
            if (window.workMode !== 'public') return;
            const q = e.target.value.trim().toUpperCase();
            listDiv.innerHTML = '';
            if (!q) return;

            const matches = (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) ||
                (u.name || '').toUpperCase().includes(q)
            ).slice(0, 15);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small">查無符合的藥師</div>';
                return;
            }

            matches.forEach(u => {
                const item = document.createElement('div');
                item.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`;
                item.addEventListener('click', () => {
                    window.selectedTransferOperator = { empId: u.user_id, name: u.name };
                    inputEl.value = `${u.name} (${u.user_id})`;
                    if (displayEl) displayEl.textContent = `目前：${u.name} (${u.user_id})`;
                    listDiv.innerHTML = '';
                });
                listDiv.appendChild(item);
            });
        });

        document.addEventListener('click', (e) => {
            if (e.target !== inputEl && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
            }
        });
    }
}
