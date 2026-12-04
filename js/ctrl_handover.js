// js/ctrl_handover.js
window.handoverList = [];
let currentHandoverCalcRows = [];
let currentPeriodStartStr = '';
let currentLockedEndStr = '';
let currentPeriodTransactions = [];
let actualQtyDraftMap = {};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('lockAndSaveHandoverBtn')?.addEventListener('click', lockAndUpsertHandover);
    document.getElementById('confirmHandoverBtn')?.addEventListener('click', confirmPendingHandover);
});

function toTaipeiTimeStr(raw) {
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

function nowTaipeiStr() {
    return new Date(Date.now() + 8 * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19);
}

function getCurrentStationName() {
    return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
}

function getPendingHandover() {
    return (window.handoverList || []).find(r => r.check_status === '待核對') || null;
}

function getLastCompletedHandover() {
    return (window.handoverList || []).find(r => r.check_status === '已完成') || null;
}

window.initCtrlHandoverSection = async function() {
    if (!window.currentUser) return;
    const station = getCurrentStationName();
    const badge = document.getElementById('handoverStationBadge');
    if (badge) badge.innerText = station ? `📍 ${station}` : '';

    const handoverInput = document.getElementById('handoverEmpOutput');
    if (handoverInput && !handoverInput.value) {
        handoverInput.value = window.currentUser.empId || '';
    }
    await window.fetchHandoverHistoryFromDB();
};

window.fetchHandoverHistoryFromDB = async function() {
    const station = getCurrentStationName();
    if (!station) return;
    try {
        window.handoverList = await API.get("getHandovers", { station });
        updateHandoverLockAndOptions();
        renderPendingHandoverBox();
        await recalculateHandoverInventory(false);
        renderHandoverHistory();
    } catch (err) {
        console.warn("交接班載入失敗:", err);
    }
};

function updateHandoverLockAndOptions() {
    const lastValid = (window.handoverList || []).find(r => r.check_status !== '已作廢');
    const isOpenState = lastValid && lastValid.check_status === '已完成' && lastValid.shift_type !== '當日結算交接';
    window.ctrlSystemStatus = isOpenState ? 'OPEN' : (lastValid?.shift_type === '當日結算交接' ? 'LOCKED_POST' : 'LOCKED_PRE');

    const statusText = document.getElementById('handoverStatusText');
    if (statusText) {
        statusText.innerText = isOpenState
            ? '🟢 開台作業中（可執行換班交接或當日結算交接；未接班確認前可重複鎖定更新）'
            : '🔴 關台狀態（需執行開台交接；未接班確認前可重複鎖定更新）';
    }

    const pending = getPendingHandover();
    const select = document.getElementById('handoverShiftSelect');
    if (select) {
        if (pending && pending.shift_type) {
            select.innerHTML = `<option value="${API.escapeHtml(pending.shift_type)}">${API.escapeHtml(pending.shift_type)}（待確認中）</option>`;
            select.value = pending.shift_type;
        } else if (!isOpenState) {
            select.innerHTML = '<option value="開台交接">開台交接 (開門)</option>';
        } else {
            select.innerHTML = '<option value="換班交接">換班交接</option><option value="當日結算交接">當日結算交接 (關門)</option>';
        }
    }
}

function renderPendingHandoverBox() {
    const textEl = document.getElementById('pendingHandoverDetailText');
    const receiverEmpEl = document.getElementById('receiverEmpInput');
    const remarkEl = document.getElementById('handoverRemark');
    const handoverEmpEl = document.getElementById('handoverEmpOutput');
    if (!textEl) return;

    const pending = getPendingHandover();
    if (!pending) {
        textEl.innerHTML = '目前無待接班確認的交班單。按「鎖定即時結存」建立後，在接班確認前可隨時再按一次更新時間與數量。';
        return;
    }

    if (handoverEmpEl && !handoverEmpEl.value) handoverEmpEl.value = pending.handover_emp_id || '';
    if (receiverEmpEl && !receiverEmpEl.value) receiverEmpEl.value = pending.receiver_emp_id || '';
    if (remarkEl && !remarkEl.value && pending.remark) remarkEl.value = pending.remark;

    const startStr = toTaipeiTimeStr(pending.period_start || pending.created_at);
    const endStr = toTaipeiTimeStr(pending.locked_end || pending.created_at);

    textEl.innerHTML = `
        <div><strong>單號：</strong><span class="font-monospace">${API.escapeHtml(pending.id)}</span>（${API.escapeHtml(pending.shift_type)}）</div>
        <div><strong>交班人：</strong>${API.escapeHtml(pending.handover_name)} (${API.escapeHtml(pending.handover_emp_id)})</div>
        <div><strong>接班人：</strong>${API.escapeHtml(pending.receiver_name)} (${API.escapeHtml(pending.receiver_emp_id)})</div>
        <div><strong>鎖定區間：</strong><span class="font-monospace">${API.escapeHtml(startStr)} ~ ${API.escapeHtml(endStr)}</span></div>
        <div class="text-danger mt-1">※ 尚未接班確認，可再次按「鎖定即時結存」更新時間與數量。</div>
    `;
}

function calcUnitSignedTransferQty(tx, stationName) {
    const absQty = Math.abs(Number(tx.quantity || 0));
    const outDept = (tx.out_dept || '').trim();
    const inDept = (tx.in_dept || '').trim();
    if (!stationName) return absQty;
    if (inDept === stationName && outDept !== stationName) return absQty;
    if (outDept === stationName && inDept !== stationName) return -absQty;
    return 0;
}

async function recalculateHandoverInventory(lockNow = false) {
    const station = getCurrentStationName();
    if (!station) return;

    const pending = getPendingHandover();
    const lastCompleted = getLastCompletedHandover();
    const todayPrefix = nowTaipeiStr().substring(0, 10);

    const periodStart = lastCompleted
        ? toTaipeiTimeStr(lastCompleted.locked_end || lastCompleted.completed_at || lastCompleted.created_at)
        : `${todayPrefix} 00:00:00`;

    const lockedEnd = lockNow
        ? nowTaipeiStr()
        : (pending ? toTaipeiTimeStr(pending.locked_end || pending.created_at) : nowTaipeiStr());

    currentPeriodStartStr = periodStart;
    currentLockedEndStr = lockedEnd;

    const windowInfoEl = document.getElementById('handoverWindowInfo');
    if (windowInfoEl) {
        windowInfoEl.innerText = `統計區間（台灣時間）：${periodStart} ～ ${lockedEnd}（${lockNow ? '已鎖定當下時間點' : (pending ? '待接班確認中，可再次鎖定更新' : '即時預覽，按按鈕鎖定')}）`;
    }

    // 前班結存對應表（以最近已完成交接快照的 actual_qty 或 closing_qty 為主）
    const prevSnapshotMap = new Map();
    if (lastCompleted && Array.isArray(lastCompleted.snapshot)) {
        lastCompleted.snapshot.forEach(s => {
            const val = Number(s.closing_qty ?? s.actual_qty ?? s.theoretical_qty ?? 0);
            prevSnapshotMap.set((s.inv_code || '').toUpperCase(), val);
        });
    }

    // 抓取區間內調劑、退藥與調撥紀錄（拉寬日期區間再以精準時間戳過濾）
    const startDateOnly = periodStart.substring(0, 10);
    const endDateOnly = lockedEnd.substring(0, 10);

    let allTx = [];
    try {
        const rows = await API.get("getTransactions", {
            startDate: startDateOnly,
            endDate: endDateOnly,
            category: "全部",
            isCtrl: "1"
        });
        allTx = Array.isArray(rows) ? rows : [];
    } catch (_) {
        allTx = [];
    }

    currentPeriodTransactions = allTx.filter(r => {
        if (r.record_status === '已作廢') return false;
        const ts = toTaipeiTimeStr(r.created_at);
        if (ts < periodStart || ts > lockedEnd) return false;

        if (r.record_category === '調劑') {
            return (r.station || '').trim() === station;
        }
        if (r.record_category === '調撥') {
            const outDept = (r.out_dept || '').trim();
            const inDept = (r.in_dept || '').trim();
            return outDept === station || inDept === station;
        }
        return false;
    });

    const drugs = window.ctrlDrugDB || [];
    const countBadge = document.getElementById('handoverDrugCountBadge');
    if (countBadge) countBadge.innerText = `${drugs.length} 項`;

    // 若有既有 pending 快照，保留原本填寫的實體點交量
    if (pending && Array.isArray(pending.snapshot) && !Object.keys(actualQtyDraftMap).length) {
        pending.snapshot.forEach(s => {
            if (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '') {
                actualQtyDraftMap[(s.inv_code || '').toUpperCase()] = Number(s.actual_qty);
            }
        });
    }

    currentHandoverCalcRows = drugs.map(d => {
        const inv = (d.inv_code || '').toUpperCase();
        const prevBalance = prevSnapshotMap.get(inv) ?? 0;

        const drugTxList = currentPeriodTransactions.filter(t => (t.inv_code || '').toUpperCase() === inv);

        let dispenseAdjQty = 0; // 調劑/退藥淨量
        let transferAdjQty = 0; // 調撥淨量（單位視角）

        const enrichedTx = drugTxList.map(t => {
            let delta = 0;
            let directionLabel = t.action_type || t.record_category;
            if (t.record_category === '調劑') {
                delta = Number(t.quantity || 0);
                dispenseAdjQty += delta;
                directionLabel = delta < 0 ? `調劑耗用` : `退藥回流`;
            } else if (t.record_category === '調撥') {
                delta = calcUnitSignedTransferQty(t, station);
                transferAdjQty += delta;
                directionLabel = delta >= 0
                    ? `調撥撥入 (${t.out_dept || '-'} ➔ ${t.in_dept || '-'})`
                    : `調撥撥出 (${t.out_dept || '-'} ➔ ${t.in_dept || '-'})`;
            }
            return {
                ...t,
                taipeiTime: toTaipeiTimeStr(t.created_at),
                delta,
                directionLabel
            };
        });

        const periodNetChange = dispenseAdjQty + transferAdjQty;
        const currentBalance = prevBalance + periodNetChange;
        const actualQty = actualQtyDraftMap[inv] !== undefined ? actualQtyDraftMap[inv] : currentBalance;

        return {
            inv_code: d.inv_code,
            price_code: d.price_code || '',
            drug_name: d.drug_name || '',
            prev_balance: prevBalance,
            dispense_qty: dispenseAdjQty,
            transfer_qty: transferAdjQty,
            period_net_change: periodNetChange,
            current_balance: currentBalance,
            actual_qty: actualQty,
            txList: enrichedTx
        };
    });

    renderHandoverInventoryTable();
}

function renderHandoverInventoryTable() {
    const tbody = document.getElementById('handoverInventoryBody');
    if (!tbody) return;

    if (!currentHandoverCalcRows.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-muted py-4">尚無啟用之管制藥清單</td></tr>';
        return;
    }

    tbody.innerHTML = currentHandoverCalcRows.map((row, idx) => {
        const detailId = `hoDetailRow_${idx}`;
        const netCls = row.period_net_change < 0 ? 'text-danger' : (row.period_net_change > 0 ? 'text-success' : 'text-secondary');
        const netSign = row.period_net_change > 0 ? `+${row.period_net_change}` : `${row.period_net_change}`;

        const detailRowsHtml = row.txList.length
            ? row.txList.map(t => {
                const dSign = t.delta > 0 ? `+${t.delta}` : `${t.delta}`;
                const dCls = t.delta < 0 ? 'text-danger fw-bold' : (t.delta > 0 ? 'text-success fw-bold' : 'text-muted');
                return `
                    <tr>
                        <td class="font-monospace">${API.escapeHtml(t.taipeiTime)}</td>
                        <td><span class="badge ${t.record_category === '調撥' ? 'bg-info text-dark' : 'bg-danger'}">${API.escapeHtml(t.directionLabel)}</span></td>
                        <td class="${dCls}">${dSign}</td>
                        <td>${API.escapeHtml(t.operator_name || '-')}</td>
                        <td class="text-start">${API.escapeHtml(t.patient_no || t.remark || '-')}</td>
                    </tr>
                `;
            }).join('')
            : '<tr><td colspan="5" class="text-muted py-2">此時間區間內無異動紀錄</td></tr>';

        return `
            <tr>
                <td class="fw-bold font-monospace">${API.escapeHtml(row.inv_code)}</td>
                <td class="text-start fw-bold">${API.escapeHtml(row.drug_name)}</td>
                <td class="fw-bold text-secondary">${row.prev_balance}</td>
                <td>
                    <div class="fw-bold ${netCls}">合計 ${netSign}</div>
                    <div class="text-muted" style="font-size:0.72rem;">調劑/退：${row.dispense_qty}｜調撥：${row.transfer_qty >= 0 ? '+' + row.transfer_qty : row.transfer_qty}</div>
                </td>
                <td class="fw-bold text-primary fs-6">${row.current_balance}</td>
                <td>
                    <input type="number" class="form-control form-control-sm text-center" style="width:76px;margin:0 auto;"
                        value="${row.actual_qty}"
                        onchange="onActualHandoverQtyChange('${API.escapeHtml(row.inv_code)}', this.value)">
                </td>
                <td>
                    <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="toggleHandoverDetail('${detailId}')">
                        明細 (${row.txList.length})
                    </button>
                </td>
            </tr>
            <tr id="${detailId}" class="hidden bg-light">
                <td colspan="7" class="p-2">
                    <div class="text-start small fw-bold text-secondary mb-1">
                        🕒 區間明細（${API.escapeHtml(currentPeriodStartStr)} ～ ${API.escapeHtml(currentLockedEndStr)}）
                    </div>
                    <table class="table table-sm table-bordered mb-0 bg-white">
                        <thead class="table-secondary">
                            <tr>
                                <th>時間(台灣)</th>
                                <th>類別 / 流向</th>
                                <th>異動量</th>
                                <th>操作人員</th>
                                <th>病歷／備註</th>
                            </tr>
                        </thead>
                        <tbody>${detailRowsHtml}</tbody>
                    </table>
                </td>
            </tr>
        `;
    }).join('');
}

window.toggleHandoverDetail = function(detailId) {
    document.getElementById(detailId)?.classList.toggle('hidden');
};

window.onActualHandoverQtyChange = function(invCode, val) {
    const key = (invCode || '').toUpperCase();
    const num = parseInt(val, 10);
    actualQtyDraftMap[key] = isNaN(num) ? 0 : num;
    const row = currentHandoverCalcRows.find(r => (r.inv_code || '').toUpperCase() === key);
    if (row) row.actual_qty = actualQtyDraftMap[key];
};

function validateHandoverInputs(requireReceiverPwd = false) {
    const shiftType = document.getElementById('handoverShiftSelect')?.value || '';
    const handoverEmpId = (document.getElementById('handoverEmpOutput')?.value || '').trim().toUpperCase();
    const receiverEmpId = (document.getElementById('receiverEmpInput')?.value || '').trim().toUpperCase();
    const receiverPassword = (document.getElementById('receiverPwdInput')?.value || '').trim();
    const remark = (document.getElementById('handoverRemark')?.value || '').trim();

    if (!handoverEmpId || !receiverEmpId) {
        Swal.fire('資料不完整', '請填寫交班人員編與接班人員編', 'warning');
        return null;
    }

    // 交接班若為同一人，不禁止但強制要求寫備註
    if (handoverEmpId === receiverEmpId && !remark) {
        Swal.fire('需填寫備註', '交班人與接班人為同一人時，必須填寫備註說明原因', 'warning');
        document.getElementById('handoverRemark')?.focus();
        return null;
    }

    if (requireReceiverPwd && !receiverPassword) {
        Swal.fire('請輸入密碼', '執行接班確認時，請填寫接班人密碼驗證', 'warning');
        document.getElementById('receiverPwdInput')?.focus();
        return null;
    }

    return { shiftType, handoverEmpId, receiverEmpId, receiverPassword, remark };
}

function buildSnapshotPayload() {
    return currentHandoverCalcRows.map(r => ({
        inv_code: r.inv_code,
        price_code: r.price_code,
        drug_name: r.drug_name,
        prev_balance: r.prev_balance,
        period_net_change: r.period_net_change,
        theoretical_qty: r.current_balance,
        actual_qty: r.actual_qty
    }));
}

async function lockAndUpsertHandover() {
    const form = validateHandoverInputs(false);
    if (!form) return;

    await recalculateHandoverInventory(true);

    const station = getCurrentStationName();
    const pending = getPendingHandover();
    const snapshot = buildSnapshotPayload();

    try {
        if (pending) {
            await API.post("upsertPendingHandover", {
                id: pending.id,
                station,
                shift_type: form.shiftType,
                handover_emp_id: form.handoverEmpId,
                receiver_emp_id: form.receiverEmpId,
                remark: form.remark,
                period_start: currentPeriodStartStr,
                locked_end: currentLockedEndStr,
                snapshot
            });
            await window.fetchHandoverHistoryFromDB();
            Swal.fire({
                icon: 'success',
                title: '已更新鎖定時間與結存數量',
                html: `鎖定時間：<strong>${API.escapeHtml(currentLockedEndStr)}</strong><br>在接班確認前可隨時再次按此按鈕更新。`,
                timer: 1800,
                showConfirmButton: false
            });
        } else {
            await API.post("createHandover", {
                station,
                shift_type: form.shiftType,
                handover_emp_id: form.handoverEmpId,
                receiver_emp_id: form.receiverEmpId,
                receiver_password: form.receiverPassword,
                remark: form.remark,
                period_start: currentPeriodStartStr,
                locked_end: currentLockedEndStr,
                skip_password_check: true,
                snapshot
            });
            await window.fetchHandoverHistoryFromDB();
            Swal.fire({
                icon: 'success',
                title: '已鎖定即時結存並建立交班單',
                html: `鎖定時間：<strong>${API.escapeHtml(currentLockedEndStr)}</strong><br>請核對右方藥品清單；接班確認前可重複更新。`,
                timer: 1800,
                showConfirmButton: false
            });
        }
    } catch (err) {
        Swal.fire('鎖定失敗', err.message, 'error');
    }
}

async function confirmPendingHandover() {
    const pending = getPendingHandover();
    if (!pending) {
        Swal.fire('尚無待確認單', '請先按「鎖定即時結存並產生／更新交班單」', 'info');
        return;
    }

    const form = validateHandoverInputs(true);
    if (!form) return;

    // 確認前再以最新鎖定區間同步一次快照，並封存
    await recalculateHandoverInventory(true);
    const snapshot = buildSnapshotPayload();

    try {
        await API.post("confirmHandover", {
            id: pending.id,
            station: getCurrentStationName(),
            shift_type: form.shiftType,
            handover_emp_id: form.handoverEmpId,
            receiver_emp_id: form.receiverEmpId,
            receiver_password: form.receiverPassword,
            remark: form.remark,
            period_start: currentPeriodStartStr,
            locked_end: currentLockedEndStr,
            snapshot
        });
        document.getElementById('receiverPwdInput').value = '';
        actualQtyDraftMap = {};
        await window.fetchHandoverHistoryFromDB();
        Swal.fire({
            icon: 'success',
            title: '接班確認完成，快照已封存',
            text: '可前往「交接班點交紀錄」查看本次快照數量。',
            timer: 1600,
            showConfirmButton: false
        });
    } catch (err) {
        Swal.fire('接班確認失敗', err.message, 'error');
    }
}

function renderHandoverHistory() {
    const tbody = document.getElementById('handoverHistTableBody');
    if (!tbody) return;

    if (!window.handoverList || !window.handoverList.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-muted py-4">尚無交接紀錄</td></tr>';
        return;
    }

    tbody.innerHTML = window.handoverList.map((item, idx) => {
        const snapId = `hoSnapRow_${idx}`;
        const snapList = Array.isArray(item.snapshot) ? item.snapshot : [];
        const lockedAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const startAt = toTaipeiTimeStr(item.period_start || item.created_at);

        const badgeCls = item.check_status === '已完成'
            ? 'bg-success'
            : (item.check_status === '已作廢' ? 'bg-secondary' : 'bg-warning text-dark');

        const snapRowsHtml = snapList.length
            ? snapList.map(s => `
                <tr>
                    <td class="fw-bold font-monospace">${API.escapeHtml(s.inv_code)}</td>
                    <td class="text-start">${API.escapeHtml(s.drug_name)}</td>
                    <td>${s.prev_balance ?? 0}</td>
                    <td>${s.period_net_change ?? 0}</td>
                    <td class="fw-bold text-primary">${s.theoretical_qty ?? 0}</td>
                    <td class="fw-bold text-success">${s.actual_qty ?? 0}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="6" class="text-muted py-2">無快照明細</td></tr>';

        return `
            <tr class="${item.check_status === '已作廢' ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace small">${API.escapeHtml(lockedAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(startAt)}<br>~ ${API.escapeHtml(lockedAt)}</td>
                <td class="fw-bold text-danger">${API.escapeHtml(item.shift_type)}</td>
                <td>${API.escapeHtml(item.handover_name)} (${API.escapeHtml(item.handover_emp_id)})</td>
                <td>${API.escapeHtml(item.receiver_name)} (${API.escapeHtml(item.receiver_emp_id)})</td>
                <td class="text-start small">${API.escapeHtml(item.remark || '-')}</td>
                <td><span class="badge ${badgeCls}">${API.escapeHtml(item.check_status)}</span></td>
                <td>
                    <button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="toggleHandoverDetail('${snapId}')">快照 (${snapList.length})</button>
                    ${item.check_status !== '已作廢'
                        ? `<button type="button" class="btn btn-sm btn-outline-danger" onclick="voidHandover('${item.id}')">作廢</button>`
                        : ''}
                </td>
            </tr>
            <tr id="${snapId}" class="hidden bg-light">
                <td colspan="8" class="p-2">
                    <table class="table table-sm table-bordered mb-0 bg-white small">
                        <thead class="table-secondary">
                            <tr>
                                <th>藥品代碼</th>
                                <th>藥品名稱</th>
                                <th>前班結存</th>
                                <th>當班異動</th>
                                <th>系統結存快照</th>
                                <th>實體點交快照</th>
                            </tr>
                        </thead>
                        <tbody>${snapRowsHtml}</tbody>
                    </table>
                </td>
            </tr>
        `;
    }).join('');
}

window.voidHandover = async function(id) {
    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認作廢此筆交接紀錄？',
        input: 'text',
        inputLabel: '作廢原因（作廢後可重新操作交接班）',
        inputValue: '數量不符或重作',
        showCancelButton: true,
        confirmButtonText: '確認作廢',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });
    if (!ask.isConfirmed) return;

    await API.post("updateHandoverStatus", {
        id,
        check_status: "已作廢",
        cancel_reason: (ask.value || '').trim() || "數量不符或重作",
        operator_id: window.currentUser?.empId || "",
        operator_name: window.currentUser?.name || ""
    });
    actualQtyDraftMap = {};
    await window.fetchHandoverHistoryFromDB();
};
