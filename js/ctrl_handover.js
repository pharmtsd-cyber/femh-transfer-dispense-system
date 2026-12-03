// js/ctrl_handover.js
window.handoverList = [];

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('generateHandoverBtn')?.addEventListener('click', generateHandoverRecord);
    document.getElementById('handoverHistSearchBtn')?.addEventListener('click', renderHandoverHistory);
});

window.initCtrlHandoverSection = function() {
    if (!window.currentUser) return;
    const handoverInput = document.getElementById('handoverEmpOutput');
    if (handoverInput) handoverInput.value = window.currentUser.empId;
    window.fetchHandoverHistoryFromDB();
};

window.fetchHandoverHistoryFromDB = async function() {
    if (!window.currentUser?.station) return;
    try {
        window.handoverList = await API.get("getHandovers", { station: window.currentUser.station });
        updateHandoverLockAndOptions();
        renderHandoverHistory();
        renderHandoverInventoryPreview();
    } catch (err) {
        console.warn("交接班載入失敗:", err);
    }
};

function updateHandoverLockAndOptions() {
    const lastValid = window.handoverList.find(r => r.check_status !== '已作廢');
    const isOpenState = lastValid && lastValid.check_status === '已完成' && lastValid.shift_type !== '當日結算交接';
    window.ctrlSystemStatus = isOpenState ? 'OPEN' : (lastValid?.shift_type === '當日結算交接' ? 'LOCKED_POST' : 'LOCKED_PRE');

    const statusText = document.getElementById('handoverStatusText');
    if (statusText) {
        statusText.innerText = isOpenState ? '🟢 開台作業中 (可執行換班或當日結算交接)' : '🔴 關台狀態 (需執行開台交接)';
    }

    const select = document.getElementById('handoverShiftSelect');
    if (select) {
        if (!isOpenState) {
            select.innerHTML = '<option value="開台交接">開台交接 (開門)</option>';
        } else {
            select.innerHTML = '<option value="換班交接">換班交接</option><option value="當日結算交接">當日結算交接 (關門)</option>';
        }
    }
}

function renderHandoverInventoryPreview() {
    const tbody = document.getElementById('handoverInventoryBody');
    if (!tbody) return;
    const list = window.ctrlDrugDB || [];
    tbody.innerHTML = list.map(d => `
        <tr>
            <td class="fw-bold">${API.escapeHtml(d.inv_code)}</td>
            <td class="text-start">${API.escapeHtml(d.drug_name)}</td>
            <td class="fw-bold text-primary">0</td>
            <td class="text-muted">-</td>
        </tr>
    `).join('') || '<tr><td colspan="4" class="text-muted py-4">尚無啟用之管制藥清單</td></tr>';
}

async function generateHandoverRecord() {
    const shiftType = document.getElementById('handoverShiftSelect').value;
    const handoverEmpId = document.getElementById('handoverEmpOutput').value.trim().toUpperCase();
    const receiverEmpId = document.getElementById('receiverEmpInput').value.trim().toUpperCase();
    const receiverPassword = document.getElementById('receiverPwdInput').value.trim();
    const remark = document.getElementById('handoverRemark').value.trim();

    if (!handoverEmpId || !receiverEmpId || !receiverPassword) {
        alert("❌ 請填寫交班人員編、接班人員編與接班人密碼");
        return;
    }

    const snapshot = (window.ctrlDrugDB || []).map(d => ({
        inv_code: d.inv_code,
        price_code: d.price_code,
        drug_name: d.drug_name,
        theoretical_qty: 0,
        actual_qty: 0
    }));

    try {
        await API.post("createHandover", {
            station: window.currentUser.station,
            shift_type: shiftType,
            handover_emp_id: handoverEmpId,
            receiver_emp_id: receiverEmpId,
            receiver_password: receiverPassword,
            remark,
            snapshot
        });
        document.getElementById('receiverPwdInput').value = '';
        document.getElementById('handoverRemark').value = '';
        alert("✅ 點班單已建立，請於點交紀錄中確認核對！");
        window.switchTab('ctrl-handover-history');
    } catch (err) {
        alert("❌ 交接班失敗：" + err.message);
    }
}

function renderHandoverHistory() {
    const tbody = document.getElementById('handoverHistTableBody');
    if (!tbody) return;
    tbody.innerHTML = window.handoverList.map(item => `
        <tr class="${item.check_status === '已作廢' ? 'table-secondary text-muted' : ''}">
            <td>${API.escapeHtml(item.created_at)}</td>
            <td class="fw-bold text-danger">${API.escapeHtml(item.shift_type)}</td>
            <td>${API.escapeHtml(item.handover_name)} (${API.escapeHtml(item.handover_emp_id)})</td>
            <td>${API.escapeHtml(item.receiver_name)} (${API.escapeHtml(item.receiver_emp_id)})</td>
            <td>${API.escapeHtml(item.remark)}</td>
            <td><span class="badge ${item.check_status === '已完成' ? 'bg-success' : (item.check_status === '已作廢' ? 'bg-secondary' : 'bg-warning text-dark')}">${API.escapeHtml(item.check_status)}</span></td>
            <td>
                ${item.check_status === '待核對' ? `<button class="btn btn-sm btn-success me-1" onclick="completeHandover('${item.id}')">✅ 完成</button>` : ''}
                ${item.check_status !== '已作廢' ? `<button class="btn btn-sm btn-outline-danger" onclick="voidHandover('${item.id}')">🗑️ 作廢</button>` : ''}
            </td>
        </tr>
    `).join('') || '<tr><td colspan="7" class="text-muted py-4">尚無交接紀錄</td></tr>';
}

window.completeHandover = async function(id) {
    await API.post("updateHandoverStatus", { id, check_status: "已完成" });
    await window.fetchHandoverHistoryFromDB();
};

window.voidHandover = async function(id) {
    const reason = prompt("請輸入作廢原因（作廢後可重新操作交接班）：");
    if (!reason) return;
    await API.post("updateHandoverStatus", {
        id, check_status: "已作廢", cancel_reason: reason,
        operator_id: window.currentUser.empId, operator_name: window.currentUser.name
    });
    await window.fetchHandoverHistoryFromDB();
};
