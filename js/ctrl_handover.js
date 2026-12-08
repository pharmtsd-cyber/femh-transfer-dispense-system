// js/ctrl_handover.js
window.handoverList = [];
let currentHandoverCalcRows = [];
let currentPeriodStartStr = '';
let currentLockedEndStr = '';
let currentPeriodTransactions = [];
let actualQtyDraftMap = {};

let activeViewingHandoverId = null;
let verifiedHandoverUser = null; // { empId, name, password }
let verifiedReceiverUser = null; // { empId, name, password }
let handoverOpActiveIdx = -1;
let receiverOpActiveIdx = -1;

document.addEventListener('DOMContentLoaded', () => {
    bindHandoverFormEvents();
});

function bindHandoverFormEvents() {
    const createBtn = document.getElementById('createHandoverFromListBtn');
    if (createBtn && createBtn.dataset.bound !== '1') {
        createBtn.dataset.bound = '1';
        createBtn.addEventListener('click', createHandoverAndOpenDetail);
    }

    const backBtn = document.getElementById('backToHandoverListBtn');
    if (backBtn && backBtn.dataset.bound !== '1') {
        backBtn.dataset.bound = '1';
        backBtn.addEventListener('click', () => {
            activeViewingHandoverId = null;
            window.switchTab?.('ctrl-handover-history');
        });
    }

    const updateNowBtn = document.getElementById('updateToNowHandoverBtn');
    if (updateNowBtn && updateNowBtn.dataset.bound !== '1') {
        updateNowBtn.dataset.bound = '1';
        updateNowBtn.addEventListener('click', updateHandoverToCurrentTime);
    }

    const confirmBtn = document.getElementById('confirmHandoverBtn');
    if (confirmBtn && confirmBtn.dataset.bound !== '1') {
        confirmBtn.dataset.bound = '1';
        confirmBtn.addEventListener('click', handleConfirmHandoverClick);
    }

    const unlockRehandoverBtn = document.getElementById('unlockRehandoverBtn');
    if (unlockRehandoverBtn && unlockRehandoverBtn.dataset.bound !== '1') {
        unlockRehandoverBtn.dataset.bound = '1';
        unlockRehandoverBtn.addEventListener('click', unlockToRehandover);
    }

    const shiftSel = document.getElementById('handoverShiftSelect');
    if (shiftSel && shiftSel.dataset.bound !== '1') {
        shiftSel.dataset.bound = '1';
        shiftSel.addEventListener('change', (e) => {
            applyDefaultHandoverAndReceiverForShift(e.target.value);
        });
    }

    bindPharmacistSelector({
        roleType: 'handover',
        inputId: 'handoverOpSearchInput',
        listId: 'handover-op-autocomplete-list',
        resetBtnId: 'handoverResetOpBtn',
        displayId: 'handoverOpDisplay',
        getActiveIdx: () => handoverOpActiveIdx,
        setActiveIdx: (v) => { handoverOpActiveIdx = v; },
        onVerified: (u) => {
            verifiedHandoverUser = u;
            window.selectedHandoverOperator = { empId: u.empId, name: u.name, isManual: true };
        },
        onCleared: () => {
            verifiedHandoverUser = null;
            window.selectedHandoverOperator = null;
        }
    });

    bindPharmacistSelector({
        roleType: 'receiver',
        inputId: 'receiverOpSearchInput',
        listId: 'receiver-op-autocomplete-list',
        resetBtnId: 'receiverResetOpBtn',
        displayId: 'receiverOpDisplay',
        getActiveIdx: () => receiverOpActiveIdx,
        setActiveIdx: (v) => { receiverOpActiveIdx = v; },
        onVerified: (u) => {
            verifiedReceiverUser = u;
        },
        onCleared: () => {
            verifiedReceiverUser = null;
        }
    });
}

function normalizeShiftLabel(rawShift) {
    const s = (rawShift || '').trim();
    if (s === '開門班' || s === '開台交接') return '開門班';
    if (s === '交接班' || s === '換班交接') return '交接班';
    if (s === '關門班' || s === '當日結算交接') return '關門班';
    return s || '開門班';
}

function computeNextRecommendedShift(lastValidRecord) {
    if (!lastValidRecord) return '開門班';
    const prevNormalized = normalizeShiftLabel(lastValidRecord.shift_type);
    if (prevNormalized === '關門班') return '開門班';
    if (prevNormalized === '開門班') return '交接班';
    if (prevNormalized === '交接班') return '關門班';
    return '開門班';
}

function getLatestValidHandover() {
    return (window.handoverList || []).find(r => r.check_status !== '已作廢') || null;
}

function isViewingLatestValidRecord(record) {
    const latestValid = getLatestValidHandover();
    if (!record || !latestValid) return false;
    return String(record.id) === String(latestValid.id);
}

function getActiveDetailRecord() {
    const list = window.handoverList || [];
    if (activeViewingHandoverId) {
        const found = list.find(r => String(r.id) === String(activeViewingHandoverId));
        if (found) return found;
    }
    return getLatestValidHandover() || null;
}

function findUserInDB(empId) {
    const target = (empId || '').trim().toUpperCase();
    if (!target) return null;
    return (window.realUserDB || []).find(
        u => (u.user_id || '').trim().toUpperCase() === target
    ) || null;
}

async function promptVerifyUserPassword(candidateUser, roleLabel) {
    if (!candidateUser || !candidateUser.user_id) return false;

    const ask = await Swal.fire({
        title: `🔐 ${roleLabel}密碼驗證`,
        html: `
            <div class="text-start small mb-2">
                人員：<strong>${API.escapeHtml(candidateUser.name)}</strong> (${API.escapeHtml(candidateUser.user_id)})
            </div>
        `,
        input: 'password',
        inputLabel: '請輸入該員登入密碼',
        inputPlaceholder: '請輸入密碼...',
        showCancelButton: true,
        confirmButtonText: '確認驗證',
        cancelButtonText: '取消',
        inputValidator: (val) => {
            if (!val || !val.trim()) return '請輸入密碼';
            return null;
        }
    });

    if (!ask.isConfirmed) return false;

    const pwd = (ask.value || '').trim();
    try {
        await API.post("login", { userId: candidateUser.user_id, password: pwd });
        return {
            empId: candidateUser.user_id,
            name: candidateUser.name,
            password: pwd
        };
    } catch (err) {
        await Swal.fire('密碼驗證失敗', err.message || '密碼不正確', 'error');
        return false;
    }
}

function highlightSelectorItems(listDiv, activeIdx) {
    const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
    items.forEach((el, idx) => {
        const active = idx === activeIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#e7f1ff' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

function bindPharmacistSelector({
    roleType,
    inputId,
    listId,
    resetBtnId,
    displayId,
    getActiveIdx,
    setActiveIdx,
    onVerified,
    onCleared
}) {
    const inputEl = document.getElementById(inputId);
    const listDiv = document.getElementById(listId);
    const resetBtn = document.getElementById(resetBtnId);
    const displayEl = document.getElementById(displayId);
    if (!inputEl || !listDiv) return;

    const roleLabel = roleType === 'handover' ? '交班藥師' : '接班藥師';

    const clearSelection = () => {
        onCleared();
        if (inputEl) inputEl.value = '';
        if (listDiv) listDiv.innerHTML = '';
        setActiveIdx(-1);
        if (displayEl) {
            displayEl.innerText = roleType === 'handover' ? '尚未驗證（請輸入員編或姓名搜尋）' : '尚未選擇（必填）';
        }
    };

    const pickAndVerify = async (user) => {
        if (!user) return;
        listDiv.innerHTML = '';
        setActiveIdx(-1);
        const verified = await promptVerifyUserPassword(user, roleLabel);
        if (!verified) {
            clearSelection();
            inputEl.focus();
            return;
        }
        onVerified(verified);
        inputEl.value = `${verified.name} (${verified.empId})`;
        if (displayEl) {
            displayEl.innerText = `已驗證：${verified.name} (${verified.empId})`;
        }
    };

    if (resetBtn && resetBtn.dataset.bound !== '1') {
        resetBtn.dataset.bound = '1';
        resetBtn.addEventListener('click', () => {
            clearSelection();
            inputEl.focus();
        });
    }

    if (inputEl.dataset.bound !== '1') {
        inputEl.dataset.bound = '1';

        inputEl.addEventListener('input', (e) => {
            const q = e.target.value.trim().toUpperCase();
            listDiv.innerHTML = '';
            setActiveIdx(-1);
            if (!q) return;

            const matches = (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) ||
                (u.name || '').toUpperCase().includes(q)
            ).slice(0, 15);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small p-2">查無符合人員</div>';
                return;
            }

            matches.forEach((u, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`;
                div.addEventListener('click', () => pickAndVerify(u));
                div.addEventListener('mouseenter', () => {
                    setActiveIdx(idx);
                    highlightSelectorItems(listDiv, idx);
                });
                listDiv.appendChild(div);
            });

            setActiveIdx(0);
            highlightSelectorItems(listDiv, 0);
        });

        inputEl.addEventListener('keydown', async (e) => {
            const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
            const curIdx = getActiveIdx();

            if (e.key === 'ArrowDown') {
                if (items.length) {
                    e.preventDefault();
                    const next = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
                    setActiveIdx(next);
                    highlightSelectorItems(listDiv, next);
                }
            } else if (e.key === 'ArrowUp') {
                if (items.length) {
                    e.preventDefault();
                    const prev = curIdx <= 0 ? items.length - 1 : curIdx - 1;
                    setActiveIdx(prev);
                    highlightSelectorItems(listDiv, prev);
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (items.length) {
                    const targetIdx = curIdx >= 0 ? curIdx : 0;
                    items[targetIdx]?.click();
                    return;
                }
                const typed = inputEl.value.trim();
                const idMatch = typed.match(/\(([^)]+)\)$/) ? typed.match(/\(([^)]+)\)$/)[1] : typed;
                const matchedUser = findUserInDB(idMatch);
                if (matchedUser) {
                    await pickAndVerify(matchedUser);
                } else if (typed) {
                    await Swal.fire('查無人員', `找不到「${API.escapeHtml(typed)}」對應的人員資料`, 'warning');
                }
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== inputEl && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
                setActiveIdx(-1);
            }
        });
    }
}

function initDefaultReceiverOperatorEmpty() {
    verifiedReceiverUser = null;
    const inputEl = document.getElementById('receiverOpSearchInput');
    const displayEl = document.getElementById('receiverOpDisplay');
    if (inputEl) inputEl.value = '';
    if (displayEl) displayEl.innerText = '尚未選擇（必填，選取後需驗證密碼）';
}

function toTaipeiTimeStr(raw) {
    if (!raw) return '';
    const str = String(raw).trim();

    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) {
            const tpDate = new Date(d.getTime() + 8 * 3600 * 1000);
            return tpDate.toISOString().replace('T', ' ').substring(0, 19);
        }
    }

    const matchLocal = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    if (matchLocal) {
        return `${matchLocal[1]} ${matchLocal[2]}`;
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

function getRecordEffectiveTime(rec) {
    if (!rec) return '';
    return toTaipeiTimeStr(rec.locked_end || rec.completed_at || rec.created_at || '');
}

function getLastCompletedHandover() {
    const completedList = (window.handoverList || []).filter(
        r => String(r.check_status || '').trim() === '已完成'
    );
    if (!completedList.length) return null;

    completedList.sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));
    return completedList[0];
}

window.initCtrlHandoverSection = async function() {
    if (!window.currentUser) return;
    bindHandoverFormEvents();

    const station = getCurrentStationName();
    const badge = document.getElementById('handoverStationBadge');
    const listBadge = document.getElementById('handoverHistStationBadge');
    if (badge) badge.innerText = station ? `📍 ${station}` : '';
    if (listBadge) listBadge.innerText = station ? `📍 ${station}` : '';

    initDefaultHandoverOperatorFromLogin();
    initDefaultReceiverOperatorEmpty();

    await window.fetchHandoverHistoryFromDB();
};

window.fetchHandoverHistoryFromDB = async function() {
    const station = getCurrentStationName();
    if (!station) return;
    try {
        window.handoverList = await API.get("getHandovers", { station });
        updateHandoverListDefaultShift();
        updateHandoverLockAndOptions();
        renderPendingHandoverBox();
        syncHandoverCardLockState();
        window.syncKeyHandoverWithHandoverList?.(station, window.handoverList);
        await recalculateHandoverInventory(false);
        renderHandoverHistory();
    } catch (err) {
        console.warn("交接班載入失敗:", err);
    }
};

function renderHandoverFlowStepper(station, list) {
    const flowEl = document.getElementById('handoverFlowStepper');
    if (!flowEl) return;

    const validList = (list || []).filter(r => r.check_status !== '已作廢');
    const latestValid = validList[0] || null;
    const latestShift = latestValid ? normalizeShiftLabel(latestValid.shift_type) : '';
    const latestDone = Boolean(latestValid && latestValid.check_status === '已完成');

    const isKeyStation = station === '門診藥局' || station === '住院藥局';
    const isKeyLocked = isKeyStation && typeof window.evaluateKeyLockForStation === 'function'
        ? window.evaluateKeyLockForStation(station)
        : false;

    const hasKeyRecord = isKeyStation && Array.isArray(window.keyHandoverOpdList || window.keyHandoverIpdList)
        ? ((station === '門診藥局' ? window.keyHandoverOpdList : window.keyHandoverIpdList) || [])
            .some(r => Boolean(r.custodian_done))
        : false;

    let stepHtml = '';
    if (!latestValid) {
        stepHtml = isKeyStation
            ? `<span class="text-danger">● 尚未開門班（需先完成鑰匙交接／開門班）</span> ➔ 交接班／關門班 ➔ 鑰匙交接 ➔ 隔日開門班`
            : `<span class="text-danger">● 待執行開門班</span> ➔ 交接班／關門班 ➔ 關門班 ➔ 隔日開門班`;
    } else if (latestShift === '開門班' && latestDone) {
        stepHtml = `開門班 (已完成) ➔ <span class="text-primary">● 可執行交接班／關門班</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
    } else if (latestShift === '交接班' && latestDone) {
        stepHtml = `開門班 ➔ 交接班 (已完成) ➔ <span class="text-primary">● 可執行關門班</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
    } else if (latestShift === '關門班' && latestDone) {
        if (isKeyStation && !hasKeyRecord) {
            stepHtml = `開門班 ➔ 關門班 (已完成) ➔ <span class="text-danger">● 待急診完成鑰匙交接（調劑／退藥鎖定）</span> ➔ 隔日開門班`;
        } else if (isKeyStation && isKeyLocked) {
            stepHtml = `開門班 ➔ 關門班 ➔ 鑰匙交接 (已完成／鎖定中) ➔ <span class="text-primary">● 待隔日開門班解鎖</span>`;
        } else {
            stepHtml = `開門班 ➔ 關門班 (已完成) ➔ 鑰匙交接 ➔ <span class="text-primary">● 可執行開門班（新循環）</span>`;
        }
    } else {
        stepHtml = `開門班 ➔ <span class="text-warning text-dark">● ${API.escapeHtml(latestShift || '交接單')}（${API.escapeHtml(latestValid.check_status)}中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
    }

    flowEl.innerHTML = `循環進度：${stepHtml}`;
}

function updateHandoverListDefaultShift() {
    const select = document.getElementById('handoverListShiftSelect');
    const hint = document.getElementById('handoverNextShiftHint');
    const createBtn = document.getElementById('createHandoverFromListBtn');
    const station = getCurrentStationName();
    if (!select) return;

    const latestValid = getLatestValidHandover();
    const hasPendingLatest = Boolean(latestValid && latestValid.check_status === '待核對');

    const isKeyStation = station === '門診藥局' || station === '住院藥局';
    const keyList = station === '門診藥局' ? (window.keyHandoverOpdList || []) : (window.keyHandoverIpdList || []);
    const latestKeyRec = keyList[0] || null;
    const latestShift = latestValid ? normalizeShiftLabel(latestValid.shift_type) : '';
    const latestDone = Boolean(latestValid && latestValid.check_status === '已完成');

    let blockReason = '';
    if (hasPendingLatest) {
        blockReason = `⚠️ 目前最新一筆（${latestValid.id}）為「待核對」狀態，已停用新增；請先於列表點「詳細」完成接班確認或作廢。`;
    } else if (!latestValid) {
        if (isKeyStation && keyList.length > 0 && !latestKeyRec?.custodian_done) {
            blockReason = `⚠️ 尚未完成鑰匙交接，暫不可點選「開門班」。`;
        }
    } else if (latestShift === '關門班' && latestDone) {
        if (isKeyStation && (!latestKeyRec || !latestKeyRec.custodian_done)) {
            blockReason = `⚠️ 已完成關門班，需先由急診完成「鑰匙交接」才能點選「開門班」。`;
        }
    }

    const shouldDisable = Boolean(blockReason);
    if (createBtn) {
        createBtn.disabled = shouldDisable;
        createBtn.classList.toggle('disabled', shouldDisable);
    }

    let recommended = '開門班';
    if (!latestValid) {
        recommended = '開門班';
    } else if (latestShift === '關門班' && latestDone) {
        recommended = '開門班';
    } else if (latestShift === '開門班' && latestDone) {
        recommended = '交接班';
    } else if (latestShift === '交接班' && latestDone) {
        recommended = '關門班';
    } else {
        recommended = computeNextRecommendedShift(latestValid);
    }

    select.value = recommended;
    renderHandoverFlowStepper(station, window.handoverList || []);

    if (hint) {
        if (shouldDisable) {
            hint.innerHTML = `<span class="text-danger fw-bold">${API.escapeHtml(blockReason)}</span>`;
        } else if (!latestValid) {
            hint.innerText = '尚無有效交接紀錄，預設班別為「開門班」';
        } else {
            hint.innerText = `前一筆有效交接為「${latestShift}」（${latestValid.check_status}），已自動預設為「${recommended}」`;
        }
    }
}

async function createHandoverAndOpenDetail() {
    const station = getCurrentStationName();
    const shiftType = document.getElementById('handoverListShiftSelect')?.value || '開門班';
    const loginEmpId = (window.currentUser?.empId || '').trim();

    const latestValid = getLatestValidHandover();
    if (latestValid && latestValid.check_status === '待核對') {
        await Swal.fire('尚有待核對單', '目前已有「待核對」狀態的最新交接單，請先完成接班確認或作廢', 'warning');
        return;
    }

    const { handoverOp } = resolveDefaultOperatorsForShift(shiftType);
    const effectiveHandoverEmpId = (handoverOp?.empId || loginEmpId || '').trim();

    if (!effectiveHandoverEmpId) {
        await Swal.fire('缺少交班人員', '找不到預設交班人員編或目前登入人員編', 'warning');
        return;
    }

    Swal.fire({
        title: '建立交接班中...',
        text: '正在鎖定統計起迄時間與結存並建立交接紀錄，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const nowTp = nowTaipeiStr();
        const todayPrefix = nowTp.substring(0, 10);
        const lastCompleted = getLastCompletedHandover();

        const periodStart = lastCompleted
            ? getRecordEffectiveTime(lastCompleted)
            : `${todayPrefix} 00:00:00`;
        const lockedEnd = nowTp;

        activeViewingHandoverId = null;
        currentPeriodStartStr = periodStart;
        currentLockedEndStr = lockedEnd;

        await recalculateHandoverInventoryWithRange(periodStart, lockedEnd, true, false);
        const snapshot = buildSnapshotPayload();

        const res = await API.post("createHandover", {
            station,
            shift_type: shiftType,
            handover_emp_id: effectiveHandoverEmpId,
            receiver_emp_id: "",
            receiver_password: "",
            remark: "",
            period_start: periodStart,
            locked_end: lockedEnd,
            skip_password_check: true,
            snapshot
        });

        await window.fetchHandoverHistoryFromDB();
        activeViewingHandoverId = res?.id || (getLatestValidHandover()?.id ?? null);

        await recalculateHandoverInventory(false);
        renderPendingHandoverBox();
        syncHandoverCardLockState();
        applyDefaultHandoverAndReceiverForShift(shiftType);

        const detailShiftSel = document.getElementById('handoverShiftSelect');
        if (detailShiftSel) detailShiftSel.value = shiftType;

        Swal.close();
        window.switchTab?.('ctrl-handover');
    } catch (err) {
        await Swal.fire('新增交接班失敗', err.message, 'error');
    }
}

window.openHandoverDetailById = function(handoverId) {
    activeViewingHandoverId = handoverId || null;
    window.switchTab?.('ctrl-handover');
};

function updateHandoverLockAndOptions() {
    const lastValid = getLatestValidHandover();
    const normShift = normalizeShiftLabel(lastValid?.shift_type);
    const isOpenState = lastValid && lastValid.check_status === '已完成' && normShift !== '關門班';
    window.ctrlSystemStatus = isOpenState ? 'OPEN' : (normShift === '關門班' ? 'LOCKED_POST' : 'LOCKED_PRE');

    const statusText = document.getElementById('handoverStatusText');
    const boxEl = document.getElementById('handoverCombinedStatusBox');
    if (statusText) {
        statusText.innerText = isOpenState
            ? '🟢 開台中（可執行交接班或關門班；只有最新一筆未作廢紀錄可進來更新）'
            : '🔴 關台中（需執行開門班；只有最新一筆未作廢紀錄可進來更新）';
    }
    if (boxEl) {
        boxEl.classList.toggle('alert-success', Boolean(isOpenState));
        boxEl.classList.toggle('alert-warning', !isOpenState);
    }

    const activeRec = getActiveDetailRecord();
    const select = document.getElementById('handoverShiftSelect');
    if (select && activeRec) {
        select.value = normalizeShiftLabel(activeRec.shift_type);
    }
}

function renderPendingHandoverBox() {
    const infoEl = document.getElementById('handoverPendingInfo');
    const remarkEl = document.getElementById('handoverRemark');
    if (!infoEl) return;

    const activeRec = getActiveDetailRecord();
    if (!activeRec) {
        infoEl.innerHTML = '目前無交接紀錄。請於「管藥交接班作業」清單上方選擇班別並按「新增」。';
        return;
    }

    if (remarkEl && !remarkEl.value && activeRec.remark) remarkEl.value = activeRec.remark;

    const shiftLabel = normalizeShiftLabel(activeRec.shift_type);

    infoEl.innerHTML = `
        <strong class="text-dark">檢視交接單：</strong>
        <span class="font-monospace">${API.escapeHtml(activeRec.id)}</span>
        （${API.escapeHtml(shiftLabel)}｜狀態：<strong>${API.escapeHtml(activeRec.check_status)}</strong>｜交班：${API.escapeHtml(activeRec.handover_name)} (${API.escapeHtml(activeRec.handover_emp_id)})
        ${activeRec.receiver_emp_id ? `／接班：${API.escapeHtml(activeRec.receiver_name || '')} (${API.escapeHtml(activeRec.receiver_emp_id)})` : '／尚未指定接班人'}）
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

    const activeRec = getActiveDetailRecord();
    const canEditLatest = !activeRec || (isViewingLatestValidRecord(activeRec) && activeRec.check_status !== '已完成');

    const nowTp = nowTaipeiStr();
    const todayPrefix = nowTp.substring(0, 10);
    const lastCompleted = getLastCompletedHandover();

    const completedEndStart = lastCompleted
        ? getRecordEffectiveTime(lastCompleted)
        : `${todayPrefix} 00:00:00`;

    let periodStart = '';
    let lockedEnd = '';

    if (lockNow && canEditLatest) {
        periodStart = completedEndStart;
        lockedEnd = nowTp;
    } else if (activeRec && activeRec.period_start && activeRec.locked_end) {
        periodStart = toTaipeiTimeStr(activeRec.period_start);
        lockedEnd = toTaipeiTimeStr(activeRec.locked_end);
    } else {
        periodStart = completedEndStart;
        lockedEnd = nowTp;
    }

    await recalculateHandoverInventoryWithRange(periodStart, lockedEnd, canEditLatest, !canEditLatest && Boolean(activeRec));
}

async function recalculateHandoverInventoryWithRange(periodStart, lockedEnd, canEditLatest, useSavedSnapshotOnly) {
    const station = getCurrentStationName();
    if (!station) return;

    const activeRec = getActiveDetailRecord();
    currentPeriodStartStr = toTaipeiTimeStr(periodStart);
    currentLockedEndStr = toTaipeiTimeStr(lockedEnd);

    const rangeEl = document.getElementById('handoverPeriodRangeText');
    if (rangeEl) {
        rangeEl.innerText = `統計區間（台灣時間）：起 ${currentPeriodStartStr} ～ 迄 ${currentLockedEndStr}`;
    }

    const lastCompleted = getLastCompletedHandover();
    const prevSnapshotMap = new Map();
    if (lastCompleted && Array.isArray(lastCompleted.snapshot)) {
        lastCompleted.snapshot.forEach(s => {
            const val = Number(s.closing_qty ?? s.actual_qty ?? s.theoretical_qty ?? 0);
            prevSnapshotMap.set((s.inv_code || '').toUpperCase(), val);
        });
    }

    const startDateOnly = currentPeriodStartStr.substring(0, 10);
    const endDateOnly = currentLockedEndStr.substring(0, 10);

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
        if (!ts || ts < currentPeriodStartStr || ts > currentLockedEndStr) return false;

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

    const activeSnapMap = new Map();
    if (activeRec && Array.isArray(activeRec.snapshot)) {
        activeRec.snapshot.forEach(s => {
            activeSnapMap.set((s.inv_code || '').toUpperCase(), s);
        });
    }

    const drugs = window.ctrlDrugDB || [];
    const countBadge = document.getElementById('handoverDrugCountBadge');
    if (countBadge) countBadge.innerText = `${drugs.length} 項`;

    currentHandoverCalcRows = drugs.map(d => {
        const inv = (d.inv_code || '').toUpperCase();
        const savedSnap = activeSnapMap.get(inv);

        if (useSavedSnapshotOnly && savedSnap) {
            return {
                inv_code: d.inv_code,
                price_code: d.price_code || '',
                drug_name: d.drug_name || '',
                prev_balance: Number(savedSnap.prev_balance ?? 0),
                dispense_qty: 0,
                transfer_qty: 0,
                period_net_change: Number(savedSnap.period_net_change ?? 0),
                current_balance: Number(savedSnap.theoretical_qty ?? 0),
                actual_qty: Number(savedSnap.actual_qty ?? 0),
                txList: []
            };
        }

        const prevBalance = prevSnapshotMap.get(inv) ?? 0;
        const drugTxList = currentPeriodTransactions.filter(t => (t.inv_code || '').toUpperCase() === inv);

        let dispenseAdjQty = 0;
        let transferAdjQty = 0;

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
        const actualQty = actualQtyDraftMap[inv] !== undefined
            ? Number(actualQtyDraftMap[inv])
            : (savedSnap && savedSnap.actual_qty !== undefined && savedSnap.actual_qty !== null && savedSnap.actual_qty !== ''
                ? Number(savedSnap.actual_qty)
                : currentBalance);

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

    renderHandoverInventoryTable(canEditLatest);
}

function renderHandoverInventoryTable(editable = true) {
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
            : '<tr><td colspan="5" class="text-muted py-2">無異動紀錄或已封存快照</td></tr>';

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
                    <input type="number" class="form-control form-control-sm text-center actual-qty-input" style="width:76px;margin:0 auto;"
                        value="${row.actual_qty}" ${editable ? '' : 'disabled'}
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

function validateHandoverForLock() {
    const shiftType = document.getElementById('handoverShiftSelect')?.value || '';
    const remark = (document.getElementById('handoverRemark')?.value || '').trim();

    if (!verifiedHandoverUser || !verifiedHandoverUser.empId) {
        Swal.fire('交班資料不完整', '交班作業為必填，請先選擇並驗證交班藥師', 'warning');
        document.getElementById('handoverOpSearchInput')?.focus();
        return null;
    }

    const isManualReceiver = Boolean(verifiedReceiverUser && !verifiedReceiverUser.isDefaultFromLogin);
    if (
        isManualReceiver &&
        verifiedReceiverUser?.empId &&
        verifiedReceiverUser.empId.toUpperCase() === verifiedHandoverUser.empId.toUpperCase() &&
        !remark
    ) {
        Swal.fire('需填寫備註', '交班人與接班人為同一人時，必須填寫備註說明原因', 'warning');
        document.getElementById('handoverRemark')?.focus();
        return null;
    }

    return {
        shiftType,
        handoverEmpId: verifiedHandoverUser.empId,
        receiverEmpId: verifiedReceiverUser?.empId || '',
        remark
    };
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

function syncHandoverCardLockState() {
    const activeRec = getActiveDetailRecord();
    const isLatestEditable = !activeRec || (isViewingLatestValidRecord(activeRec) && activeRec.check_status !== '已完成');
    const isCompleted = Boolean(activeRec && activeRec.check_status === '已完成');
    const isVoid = Boolean(activeRec && activeRec.check_status === '已作廢');

    const unlockedFlag = typeof window.isHandoverUnlockedForEdit === 'boolean'
        ? window.isHandoverUnlockedForEdit
        : false;

    const updateNowBtn = document.getElementById('updateToNowHandoverBtn');
    const rehandoverBtn = document.getElementById('unlockRehandoverBtn');
    const confirmBtn = document.getElementById('confirmHandoverBtn');
    const shiftSel = document.getElementById('handoverShiftSelect');
    const remarkEl = document.getElementById('handoverRemark');
    const hoInput = document.getElementById('handoverOpSearchInput');
    const hoReset = document.getElementById('handoverResetOpBtn');

    const cardEditable = isLatestEditable && (unlockedFlag || activeRec?.check_status === '待核對');

    if (shiftSel) shiftSel.disabled = !isLatestEditable || isVoid;
    if (hoInput) hoInput.disabled = !isLatestEditable || isVoid;
    if (hoReset) hoReset.disabled = !isLatestEditable || isVoid;
    if (remarkEl) remarkEl.disabled = !isLatestEditable || isVoid;
    if (updateNowBtn) {
        updateNowBtn.classList.toggle('hidden', !isLatestEditable || isVoid);
        updateNowBtn.disabled = !isLatestEditable || isVoid;
    }
    if (rehandoverBtn) rehandoverBtn.classList.toggle('hidden', !isCompleted);
    if (confirmBtn) confirmBtn.disabled = !isLatestEditable || isVoid;

    document.querySelectorAll('.actual-qty-input').forEach(inp => {
        inp.disabled = !cardEditable || isVoid;
    });

    const currentShiftVal = shiftSel?.value || activeRec?.shift_type || '開門班';
    applyDefaultHandoverAndReceiverForShift(currentShiftVal);
}

async function updateHandoverToCurrentTime() {
    const targetRec = getActiveDetailRecord() || getPendingHandover() || getLatestValidHandover();
    const handoverId = String(targetRec?.id || '').trim();

    if (!handoverId || !isViewingLatestValidRecord(targetRec) || targetRec.check_status === '已完成') {
        await Swal.fire('無法更新', '僅最新一筆未完成且未作廢的交接紀錄可更新至目前時間', 'warning');
        return;
    }

    const remarkVal = (document.getElementById('handoverRemark')?.value || '').trim();
    if (typeof ensureRemarkWhenBalanceDiffers === 'function' && !ensureRemarkWhenBalanceDiffers(remarkVal)) {
        return;
    }

    if (!verifiedHandoverUser?.empId) {
        const fallbackEmp = String(
            window.selectedHandoverOperator?.empId ||
            targetRec.handover_emp_id ||
            window.currentUser?.empId ||
            ''
        ).trim();
        const fallbackName = String(
            window.selectedHandoverOperator?.name ||
            targetRec.handover_name ||
            window.currentUser?.name ||
            ''
        ).trim();
        if (fallbackEmp) {
            verifiedHandoverUser = {
                empId: fallbackEmp,
                name: fallbackName,
                password: ''
            };
        }
    }

    const form = validateHandoverForLock();
    if (!form) return;

    const station = String(getCurrentStationName() || targetRec.station || '').trim();
    const shiftType = String(form.shiftType || targetRec.shift_type || '開門班').trim();
    const cleanHandoverEmpId = String(form.handoverEmpId || '').trim();

    if (!handoverId || !station || !shiftType || !cleanHandoverEmpId) {
        await Swal.fire(
            '缺少交接單編號或人員資訊',
            `單號：${handoverId || '無'}／單位：${station || '無'}／班別：${shiftType || '無'}／交班員編：${cleanHandoverEmpId || '無'}`,
            'error'
        );
        return;
    }

    Swal.fire({
        title: '更新至目前時間中...',
        text: '正在依目前台灣時間重新計算結存與寫入交接單，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        await recalculateHandoverInventory(true);

        const snapshot = buildSnapshotPayload();
        // 僅在「手動選取接班人」或「原單據已有接班人」時才帶入 receiver_emp_id；預設登入者不帶入
        const manualReceiverId = (verifiedReceiverUser && !verifiedReceiverUser.isDefaultFromLogin)
            ? String(verifiedReceiverUser.empId || '').trim()
            : '';
        const receiverId = manualReceiverId || String(targetRec.receiver_emp_id || '').trim();

        await API.post("upsertPendingHandover", {
            id: handoverId,
            station,
            shift_type: shiftType,
            handover_emp_id: cleanHandoverEmpId,
            receiver_emp_id: receiverId,
            remark: form.remark,
            period_start: toTaipeiTimeStr(currentPeriodStartStr),
            locked_end: toTaipeiTimeStr(currentLockedEndStr),
            snapshot
        });

        activeViewingHandoverId = handoverId;
        await window.fetchHandoverHistoryFromDB();

        await Swal.fire({
            icon: 'success',
            title: '已更新至目前時間',
            html: `統計結束時間：<strong>${API.escapeHtml(toTaipeiTimeStr(currentLockedEndStr))}</strong>`,
            timer: 1500,
            showConfirmButton: false
        });
    } catch (err) {
        const errMsg = err?.message || '未知錯誤';
        await Swal.fire('更新失敗', errMsg, 'error');
    }
}


async function lockAndUpsertHandover() {
    const targetRec = getActiveDetailRecord() || getPendingHandover() || getLatestValidHandover();
    const handoverId = String(targetRec?.id || '').trim();

    if (!handoverId || !isViewingLatestValidRecord(targetRec) || targetRec.check_status === '已完成') {
        await Swal.fire('無法鎖定', '僅最新一筆未完成且未作廢的交接紀錄可執行鎖定交班', 'warning');
        return;
    }

    const remarkVal = (document.getElementById('handoverRemark')?.value || '').trim();
    if (typeof ensureRemarkWhenBalanceDiffers === 'function' && !ensureRemarkWhenBalanceDiffers(remarkVal)) {
        return;
    }

    if (!verifiedHandoverUser?.empId) {
        const fallbackEmp = String(
            window.selectedHandoverOperator?.empId ||
            targetRec.handover_emp_id ||
            window.currentUser?.empId ||
            ''
        ).trim();
        const fallbackName = String(
            window.selectedHandoverOperator?.name ||
            targetRec.handover_name ||
            window.currentUser?.name ||
            ''
        ).trim();
        if (fallbackEmp) {
            verifiedHandoverUser = {
                empId: fallbackEmp,
                name: fallbackName,
                password: ''
            };
        }
    }

    const form = validateHandoverForLock();
    if (!form) return;

    const station = String(getCurrentStationName() || targetRec.station || '').trim();
    const shiftType = String(form.shiftType || targetRec.shift_type || '開門班').trim();
    const cleanHandoverEmpId = String(form.handoverEmpId || '').trim();

    if (!handoverId || !station || !shiftType || !cleanHandoverEmpId) {
        await Swal.fire(
            '缺少交接單編號或人員資訊',
            `單號：${handoverId || '無'}／單位：${station || '無'}／班別：${shiftType || '無'}／交班員編：${cleanHandoverEmpId || '無'}`,
            'error'
        );
        return;
    }

    const ask = await Swal.fire({
        icon: 'question',
        title: '確認鎖定目前時間點結存？',
        html: `交班人員：<strong>${API.escapeHtml(verifiedHandoverUser.name)} (${API.escapeHtml(cleanHandoverEmpId)})</strong><br>班別：<strong>${API.escapeHtml(shiftType)}</strong><br>鎖定後將更新交班單時間與結存，確定要執行嗎？`,
        showCancelButton: true,
        confirmButtonText: '確定鎖定',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });
    if (!ask.isConfirmed) return;

    Swal.fire({
        title: '鎖定交班中...',
        text: '正在重新計算結存與寫入交接單，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        await recalculateHandoverInventory(true);

        const snapshot = buildSnapshotPayload();
        const receiverId = String(form.receiverEmpId || targetRec.receiver_emp_id || '').trim();

        await API.post("upsertPendingHandover", {
            id: handoverId,
            station,
            shift_type: shiftType,
            handover_emp_id: cleanHandoverEmpId,
            receiver_emp_id: receiverId,
            remark: form.remark,
            period_start: toTaipeiTimeStr(currentPeriodStartStr),
            locked_end: toTaipeiTimeStr(currentLockedEndStr),
            snapshot
        });

        activeViewingHandoverId = handoverId;
        await window.fetchHandoverHistoryFromDB();

        await Swal.fire({
            icon: 'success',
            title: '已鎖定並更新交班單',
            html: `鎖定時間：<strong>${API.escapeHtml(toTaipeiTimeStr(currentLockedEndStr))}</strong><br>交班表單已鎖定，如需再次更新請按「解鎖更新」。`,
            timer: 1800,
            showConfirmButton: false
        });
    } catch (err) {
        const errMsg = err?.message || '未知錯誤';
        await Swal.fire('鎖定失敗 (400/API)', errMsg, 'error');
    }
}

async function unlockHandoverForUpdate() {
    const activeRec = getActiveDetailRecord();
    if (!activeRec || !isViewingLatestValidRecord(activeRec) || activeRec.check_status !== '待核對') return;

    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認解鎖交班表單以重新更新？',
        text: '解鎖後可重新選擇班別或交班藥師，並再次按「鎖定交班」更新時間與結存數量。',
        showCancelButton: true,
        confirmButtonText: '確定解鎖更新',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });
    if (!ask.isConfirmed) return;

    const shiftSel = document.getElementById('handoverShiftSelect');
    const hoInput = document.getElementById('handoverOpSearchInput');
    const hoReset = document.getElementById('handoverResetOpBtn');
    const lockBtn = document.getElementById('lockAndSaveHandoverBtn');
    const unlockUpdateBtn = document.getElementById('unlockUpdateHandoverBtn');
    const hoBadge = document.getElementById('handoverLockStateBadge');

    if (shiftSel) shiftSel.disabled = false;
    if (hoInput) hoInput.disabled = false;
    if (hoReset) hoReset.disabled = false;
    lockBtn?.classList.remove('hidden');
    unlockUpdateBtn?.classList.add('hidden');
    if (hoBadge) {
        hoBadge.className = 'badge bg-warning text-dark';
        hoBadge.innerText = '解鎖更新中';
    }
}

async function promptReceiverPasswordForConfirm(receiverEmpId, receiverName) {
    const displayUser = receiverName && receiverEmpId
        ? `${receiverName} (${receiverEmpId})`
        : (receiverName || receiverEmpId);

    const ask = await Swal.fire({
        title: '接班確認密碼驗證',
        html: `
            <div class="text-start small">
                <div class="mb-2">
                    接班藥師：<strong class="text-primary">${API.escapeHtml(displayUser)}</strong>
                </div>
                <label for="swalConfirmReceiverPwd" class="form-label fw-bold mb-1">請輸入接班藥師密碼：</label>
                <input type="password" id="swalConfirmReceiverPwd" class="form-control form-control-sm" placeholder="請輸入登入密碼" autocomplete="off">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '確認並封存',
        cancelButtonText: '取消',
        confirmButtonColor: '#198754',
        didOpen: () => {
            setTimeout(() => document.getElementById('swalConfirmReceiverPwd')?.focus(), 50);
        },
        preConfirm: () => {
            const pwd = (document.getElementById('swalConfirmReceiverPwd')?.value || '').trim();
            if (!pwd) {
                Swal.showValidationMessage('請輸入接班藥師密碼');
                return false;
            }
            return pwd;
        }
    });

    return ask.isConfirmed ? ask.value : null;
}

async function handleConfirmHandoverClick() {
    const activeRec = typeof getActiveDetailRecord === 'function' ? getActiveDetailRecord() : null;
    if (!activeRec || !activeRec.id) {
        await Swal.fire('無法封存', '找不到目前檢視的待核對交接單', 'warning');
        return;
    }
    if (activeRec.check_status !== '待核對') {
        await Swal.fire('無法封存', `目前交接單狀態為「${activeRec.check_status}」，僅待核對單據可執行接班確認`, 'warning');
        return;
    }

    const shiftType = document.getElementById('handoverShiftSelect')?.value || activeRec.shift_type || '開門班';
    const remark = (document.getElementById('handoverRemark')?.value || '').trim();

    if (typeof ensureRemarkWhenBalanceDiffers === 'function' && !ensureRemarkWhenBalanceDiffers(remark)) {
        return;
    }

    const handoverEmpId = String(
        verifiedHandoverUser?.empId ||
        window.selectedHandoverOperator?.empId ||
        activeRec.handover_emp_id ||
        ''
    ).trim();

    let receiverEmpId = String(verifiedReceiverUser?.empId || '').trim();
    let receiverName = String(verifiedReceiverUser?.name || '').trim();

    if (!receiverEmpId) {
        const rawInput = (document.getElementById('receiverOpSearchInput')?.value || '').trim();
        if (rawInput) {
            const m = rawInput.match(/\(([^)]+)\)$/);
            const idCandidate = (m ? m[1] : rawInput).trim().toUpperCase();
            const found = (window.realUserDB || []).find(
                u => (u.user_id || '').trim().toUpperCase() === idCandidate ||
                     (u.name || '').trim().toUpperCase() === rawInput.toUpperCase()
            );
            if (found) {
                receiverEmpId = found.user_id;
                receiverName = found.name;
            }
        }
    }

    if (!handoverEmpId) {
        await Swal.fire('缺少交班人', '請先確認交班藥師', 'warning');
        return;
    }
    if (!receiverEmpId) {
        await Swal.fire('缺少接班人', '請先選擇接班藥師', 'warning');
        return;
    }

    if (handoverEmpId.toUpperCase() === receiverEmpId.toUpperCase() && !remark) {
        await Swal.fire('請填寫備註', '交班藥師與接班藥師為同一人時，必須填寫原因備註', 'warning');
        document.getElementById('handoverRemark')?.focus();
        return;
    }

    const receiverPassword = await promptReceiverPasswordForConfirm(receiverEmpId, receiverName);
    if (!receiverPassword) return;

    Swal.fire({
        title: '接班確認封存中...',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const snapshot = typeof buildSnapshotPayload === 'function' ? buildSnapshotPayload() : [];
        const periodStart = currentPeriodStartStr || activeRec.period_start || '';
        const lockedEnd = currentLockedEndStr || activeRec.locked_end || nowTaipeiStr();

        await API.post('confirmHandover', {
            id: activeRec.id,
            shift_type: shiftType,
            handover_emp_id: handoverEmpId,
            receiver_emp_id: receiverEmpId,
            receiver_password: receiverPassword,
            remark,
            period_start: periodStart,
            locked_end: lockedEnd,
            snapshot
        });

        await window.fetchHandoverHistoryFromDB?.();
        renderPendingHandoverBox?.();
        syncHandoverCardLockState?.();

        await Swal.fire({
            icon: 'success',
            title: '已完成接班確認並封存',
            timer: 1500,
            showConfirmButton: false
        });
    } catch (err) {
        await Swal.fire('接班確認失敗', err.message || '密碼驗證失敗或封存錯誤', 'error');
    }
}

async function unlockToRehandover() {
    const latestValid = getLatestValidHandover();
    if (!latestValid || latestValid.check_status !== '已完成') return;

    const auth = await promptVoidHandoverWithPharmacist(
        '接班確認誤按或需重新交班',
        '作廢重新交班驗證'
    );
    if (!auth) return;

    Swal.fire({
        title: '作廢並開放重新交班中...',
        text: '正在更新交接紀錄狀態，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        await API.post("updateHandoverStatus", {
            id: latestValid.id,
            check_status: "已作廢",
            cancel_reason: auth.reason,
            void_reason: auth.reason,
            updated_at: auth.edited_at,
            edited_at: auth.edited_at,
            operator_id: auth.operator_id,
            operator_name: auth.operator_name
        });
        actualQtyDraftMap = {};
        activeViewingHandoverId = null;
        initDefaultHandoverOperatorFromLogin();
        initDefaultReceiverOperatorEmpty();
        await window.fetchHandoverHistoryFromDB();
        await Swal.fire({
            icon: 'success',
            title: '已作廢並開放重新交班',
            timer: 1400,
            showConfirmButton: false
        });
    } catch (err) {
        await Swal.fire('作廢失敗', err.message, 'error');
    }
}

function renderHandoverHistory() {
    const tbody = document.getElementById('handoverHistTableBody');
    if (!tbody) return;

    if (!window.handoverList || !window.handoverList.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="text-muted py-4">尚無交接紀錄</td></tr>';
        return;
    }

    const latestValid = getLatestValidHandover();

    tbody.innerHTML = window.handoverList.map((item) => {
        const lockedAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const startAt = toTaipeiTimeStr(item.period_start || item.created_at);
        const endAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const shiftLabel = normalizeShiftLabel(item.shift_type);

        const isLatestValidRow = Boolean(latestValid && String(item.id) === String(latestValid.id));
        const isCompleted = item.check_status === '已完成';
        const isVoid = item.check_status === '已作廢';

        const voidReasonText = isVoid
            ? (item.void_reason || item.cancel_reason || item.remark || '-')
            : '-';

        const updatedAtText = (item.updated_at || item.edited_at || item.completed_at)
            ? toTaipeiTimeStr(item.updated_at || item.edited_at || item.completed_at)
            : lockedAt;

        const updatedByText = item.updated_by_name
            || item.operator_name
            || (isCompleted ? item.receiver_name : item.handover_name)
            || '-';

        const badgeCls = isCompleted
            ? 'bg-success'
            : (isVoid ? 'bg-secondary' : 'bg-warning text-dark');

        let actionButtonsHtml = `<button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="openHandoverDetailById('${API.escapeHtml(item.id)}')">詳細</button>`;

        if (isLatestValidRow && !isVoid && !isCompleted) {
            actionButtonsHtml += `<button type="button" class="btn btn-sm btn-outline-danger" onclick="voidHandover('${item.id}')">作廢</button>`;
        }

        return `
            <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace small">${API.escapeHtml(lockedAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(startAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(endAt)}</td>
                <td class="fw-bold text-danger">${API.escapeHtml(shiftLabel)}</td>
                <td>${API.escapeHtml(item.handover_name || '-')}</td>
                <td>${API.escapeHtml(item.receiver_name || '-')}</td>
                <td class="text-start small">${API.escapeHtml(item.remark || '-')}</td>
                <td class="text-start small text-danger">${API.escapeHtml(voidReasonText)}</td>
                <td class="font-monospace small">${API.escapeHtml(updatedAtText)}</td>
                <td class="small">${API.escapeHtml(updatedByText)}</td>
                <td><span class="badge ${badgeCls}">${API.escapeHtml(item.check_status)}</span></td>
                <td>${actionButtonsHtml}</td>
            </tr>
        `;
    }).join('');
}

window.voidHandover = async function(id) {
    const latestValid = getLatestValidHandover();
    if (!latestValid || String(latestValid.id) !== String(id)) {
        Swal.fire('無法作廢', '僅最新一筆未作廢的交接紀錄可執行作廢', 'warning');
        return;
    }
    if (latestValid.check_status === '已完成') {
        Swal.fire('無法作廢', '已完成交班的紀錄不可直接作廢，請於詳細頁使用「作廢重新交班」', 'warning');
        return;
    }

    const auth = await promptVoidHandoverWithPharmacist('輸入錯誤', '作廢交接紀錄驗證');
    if (!auth) return;

    Swal.fire({
        title: '作廢處理中...',
        text: '正在寫入作廢紀錄，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        await API.post("updateHandoverStatus", {
            id,
            check_status: "已作廢",
            cancel_reason: auth.reason,
            void_reason: auth.reason,
            updated_at: auth.edited_at,
            edited_at: auth.edited_at,
            operator_id: auth.operator_id,
            operator_name: auth.operator_name
        });
        actualQtyDraftMap = {};
        activeViewingHandoverId = null;
        await window.fetchHandoverHistoryFromDB();
        await Swal.fire({
            icon: 'success',
            title: '已完成作廢',
            timer: 1200,
            showConfirmButton: false
        });
    } catch (err) {
        await Swal.fire('作廢失敗', err.message, 'error');
    }
};

async function promptVoidHandoverWithPharmacist(defaultReason = '輸入錯誤', titleText = '作廢交接紀錄驗證') {
    const defaultOp = window.currentUser?.empId
        ? { user_id: window.currentUser.empId, name: window.currentUser.name || '' }
        : null;

    let selectedVoidUser = defaultOp ? { ...defaultOp } : null;
    let activeIdx = -1;

    const result = await Swal.fire({
        title: titleText,
        html: `
            <div class="text-start small">
                <label class="form-label fw-bold mb-1">操作藥師（輸入員編或姓名篩選）：</label>
                <div class="position-relative mb-2">
                    <input type="text" id="swalVoidOpInput" class="form-control form-control-sm" autocomplete="off"
                        value="${defaultOp ? API.escapeHtml(`${defaultOp.name} (${defaultOp.user_id})`) : ''}"
                        placeholder="輸入員編或姓名...">
                    <div id="swalVoidOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index: 2050; max-height: 170px; overflow-y: auto;"></div>
                </div>
                <div class="text-primary fw-bold mb-2" id="swalVoidOpSelected">
                    ${defaultOp ? `已選：${API.escapeHtml(defaultOp.name)} (${API.escapeHtml(defaultOp.user_id)})` : '尚未選擇藥師'}
                </div>

                <label for="swalVoidPwdInput" class="form-label fw-bold mb-1">藥師密碼：</label>
                <input type="password" id="swalVoidPwdInput" class="form-control form-control-sm mb-2" placeholder="請輸入該藥師登入密碼">

                <label for="swalVoidReasonInput" class="form-label fw-bold mb-1">作廢理由：</label>
                <input type="text" id="swalVoidReasonInput" class="form-control form-control-sm mb-2" value="${API.escapeHtml(defaultReason)}" placeholder="請輸入作廢理由">

                <div class="text-muted">紀錄編輯時間（台灣時間）：<span class="font-monospace">${API.escapeHtml(nowTaipeiStr())}</span></div>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '確認作廢',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545',
        didOpen: () => {
            const inputEl = document.getElementById('swalVoidOpInput');
            const dropEl = document.getElementById('swalVoidOpDropdown');
            const selEl = document.getElementById('swalVoidOpSelected');
            if (!inputEl || !dropEl) return;

            const renderMatches = (q) => {
                const kw = (q || '').trim().toUpperCase();
                dropEl.innerHTML = '';
                activeIdx = -1;
                if (!kw) return;

                const matches = (window.realUserDB || []).filter(u =>
                    (u.user_id || '').toUpperCase().includes(kw) ||
                    (u.name || '').toUpperCase().includes(kw)
                ).slice(0, 12);

                if (!matches.length) {
                    dropEl.innerHTML = '<div class="list-group-item list-group-item-action small text-muted py-1">查無符合藥師</div>';
                    return;
                }

                matches.forEach((u, idx) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'list-group-item list-group-item-action small py-1';
                    btn.textContent = `${u.name} (${u.user_id})`;
                    btn.addEventListener('click', () => {
                        selectedVoidUser = { user_id: u.user_id, name: u.name };
                        inputEl.value = `${u.name} (${u.user_id})`;
                        if (selEl) selEl.textContent = `已選：${u.name} (${u.user_id})`;
                        dropEl.innerHTML = '';
                        activeIdx = -1;
                        document.getElementById('swalVoidPwdInput')?.focus();
                    });
                    dropEl.appendChild(btn);
                });
                activeIdx = 0;
                dropEl.firstElementChild?.classList.add('active');
            };

            inputEl.addEventListener('input', (e) => {
                selectedVoidUser = null;
                if (selEl) selEl.textContent = '請從下拉清單選擇藥師';
                renderMatches(e.target.value);
            });

            inputEl.addEventListener('keydown', (e) => {
                const items = Array.from(dropEl.querySelectorAll('button.list-group-item-action'));
                if (!items.length) return;
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    activeIdx = (activeIdx + 1) % items.length;
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    activeIdx = (activeIdx - 1 + items.length) % items.length;
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    items[activeIdx >= 0 ? activeIdx : 0]?.click();
                    return;
                }
                items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
            });
        },
        preConfirm: () => {
            const rawInput = (document.getElementById('swalVoidOpInput')?.value || '').trim();
            if (!selectedVoidUser && rawInput) {
                const m = rawInput.match(/\(([^)]+)\)$/);
                const idCandidate = (m ? m[1] : rawInput).trim().toUpperCase();
                const found = (window.realUserDB || []).find(
                    u => (u.user_id || '').trim().toUpperCase() === idCandidate ||
                         (u.name || '').trim().toUpperCase() === rawInput.toUpperCase()
                );
                if (found) selectedVoidUser = { user_id: found.user_id, name: found.name };
            }

            const pwd = (document.getElementById('swalVoidPwdInput')?.value || '').trim();
            const reason = (document.getElementById('swalVoidReasonInput')?.value || '').trim();

            if (!selectedVoidUser || !selectedVoidUser.user_id) {
                Swal.showValidationMessage('請先選擇操作藥師');
                return false;
            }
            if (!pwd) {
                Swal.showValidationMessage('請輸入藥師密碼');
                return false;
            }
            if (!reason) {
                Swal.showValidationMessage('請輸入作廢理由');
                return false;
            }

            return {
                operator_id: selectedVoidUser.user_id,
                operator_name: selectedVoidUser.name,
                password: pwd,
                reason,
                edited_at: nowTaipeiStr()
            };
        }
    });

    if (!result.isConfirmed || !result.value) return null;

    try {
        await API.post("login", {
            userId: result.value.operator_id,
            password: result.value.password
        });
        return result.value;
    } catch (err) {
        await Swal.fire('密碼驗證失敗', err.message || '藥師密碼不正確', 'error');
        return null;
    }
}

function getLastCompletedCloseHandover() {
    const closeList = (window.handoverList || []).filter(r => {
        if (!r || r.check_status !== '已完成') return false;
        const s = normalizeShiftLabel(r.shift_type);
        return s === '關門班';
    });
    if (!closeList.length) return null;

    closeList.sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));
    return closeList[0];
}

function getHandoverDiscrepancyItems() {
    return (currentHandoverCalcRows || []).filter(row => {
        const theo = Number(row.current_balance ?? 0);
        const act = Number(row.actual_qty ?? theo);
        return act !== theo;
    });
}

function ensureRemarkWhenBalanceDiffers(remarkText) {
    const diffs = getHandoverDiscrepancyItems();
    if (!diffs.length) return true;

    const cleanRemark = String(remarkText || '').trim();
    if (cleanRemark) return true;

    const summary = diffs
        .slice(0, 5)
        .map(d => `${d.drug_name || d.inv_code}（當班結存 ${d.current_balance} / 實體點交 ${d.actual_qty}）`)
        .join('、');

    Swal.fire(
        '實體點交與當班結存不符',
        `偵測到 ${diffs.length} 項實體點交與當班結存不同（${summary}${diffs.length > 5 ? ' 等' : ''}），請於「備註」欄位填寫原因後再執行。`,
        'warning'
    );
    document.getElementById('handoverRemark')?.focus();
    return false;
}

function getLatestValidCloseHandover() {
    const closeList = (window.handoverList || []).filter(r => {
        if (!r || r.check_status === '已作廢') return false;
        return normalizeShiftLabel(r.shift_type) === '關門班';
    });
    if (!closeList.length) return null;

    closeList.sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));
    return closeList[0];
}

function getLatestValidHandoverReceiver() {
    const validList = (window.handoverList || []).filter(r => r && r.check_status !== '已作廢');
    if (!validList.length) return null;

    validList.sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));
    const latest = validList[0];
    const empId = String(latest?.receiver_emp_id || '').trim();
    const name = String(latest?.receiver_name || '').trim();
    if (!empId && !name) return null;

    let resolvedEmpId = empId;
    if (!resolvedEmpId && name && Array.isArray(window.realUserDB)) {
        const matched = window.realUserDB.find(u => String(u.name || '').trim() === name);
        if (matched) resolvedEmpId = String(matched.user_id || '').trim();
    }

    return { empId: resolvedEmpId, name };
}

function resolveDefaultOperatorsForShift(shiftType) {
    const normalizedShift = normalizeShiftLabel(
        shiftType || document.getElementById('handoverListShiftSelect')?.value || document.getElementById('handoverShiftSelect')?.value || ''
    );
    const loginEmpId = String(window.currentUser?.empId || '').trim();
    const loginName = String(window.currentUser?.name || '').trim();

    let handoverOp = { empId: loginEmpId, name: loginName };

    if (normalizedShift === '開門班') {
        const lastClose = getLatestValidCloseHandover();
        let closeEmpId = String(lastClose?.receiver_emp_id || '').trim();
        const closeName = String(lastClose?.receiver_name || '').trim();
        if (!closeEmpId && closeName && Array.isArray(window.realUserDB)) {
            const matched = window.realUserDB.find(u => String(u.name || '').trim() === closeName);
            if (matched) closeEmpId = String(matched.user_id || '').trim();
        }
        if (closeEmpId || closeName) {
            handoverOp = { empId: closeEmpId, name: closeName };
        }
    } else if (normalizedShift === '交接班' || normalizedShift === '關門班') {
        const prevRec = getLatestValidHandoverReceiver();
        if (prevRec && (prevRec.empId || prevRec.name)) {
            handoverOp = prevRec;
        }
    }

    const receiverOp = { empId: loginEmpId, name: loginName };
    return { handoverOp, receiverOp };
}

function initDefaultHandoverOperatorFromLogin() {
    const loginEmpId = String(window.currentUser?.empId || '').trim();
    const loginName = String(window.currentUser?.name || '').trim();
    setHandoverOperatorDisplay(loginEmpId, loginName, false);
}

function setHandoverOperatorDisplay(empId, name, isManual = false) {
    const cleanId = String(empId || '').trim();
    const cleanName = String(name || '').trim();
    const displayText = cleanName && cleanId
        ? `${cleanName} (${cleanId})`
        : (cleanName || cleanId || '');

    const inputEl = document.getElementById('handoverOpSearchInput');
    if (inputEl) {
        inputEl.value = displayText;
    }

    const hintEl = document.getElementById('handoverOpDisplay');
    if (hintEl) {
        if (!displayText) {
            hintEl.innerText = '尚未驗證';
            hintEl.classList.remove('text-success');
            hintEl.classList.add('text-danger');
        } else {
            hintEl.innerText = isManual
                ? `已指定交班藥師：${displayText}（可修改或重置）`
                : `預設交班藥師：${displayText}（可修改或重置）`;
            hintEl.classList.remove('text-danger');
            hintEl.classList.add('text-success');
        }
    }

    const badgeEl = document.getElementById('handoverLockStateBadge');
    if (badgeEl) {
        if (displayText) {
            badgeEl.innerText = '已帶入交班人';
            badgeEl.className = 'badge bg-info text-dark';
        } else {
            badgeEl.innerText = '未鎖定';
            badgeEl.className = 'badge bg-warning text-dark';
        }
    }

    if (cleanId || cleanName) {
        verifiedHandoverUser = {
            empId: cleanId,
            name: cleanName,
            password: verifiedHandoverUser?.empId === cleanId ? (verifiedHandoverUser?.password || '') : ''
        };
        window.selectedHandoverOperator = { empId: cleanId, name: cleanName, isManual };
    } else {
        verifiedHandoverUser = null;
        window.selectedHandoverOperator = null;
    }
}

function setReceiverOperatorDisplay(empId, name, isManual = false) {
    const cleanId = String(empId || '').trim();
    const cleanName = String(name || '').trim();
    const displayText = cleanName && cleanId
        ? `${cleanName} (${cleanId})`
        : (cleanName || cleanId || '');

    const inputEl = document.getElementById('receiverOpSearchInput');
    if (inputEl) {
        inputEl.value = displayText;
    }

    const hintEl = document.getElementById('receiverOpDisplay');
    if (hintEl) {
        if (!displayText) {
            hintEl.innerText = '尚未選擇（必填，選取後需驗證密碼）';
        } else {
            hintEl.innerText = isManual
                ? `已選接班藥師：${displayText}`
                : `預設接班藥師：${displayText}（可修改或重置）`;
        }
    }

    const badgeEl = document.getElementById('receiverLockStateBadge');
    if (badgeEl) {
        if (displayText) {
            badgeEl.innerText = '已帶入接班人';
            badgeEl.className = 'badge bg-info text-dark';
        } else {
            badgeEl.innerText = '尚未鎖定';
            badgeEl.className = 'badge bg-secondary';
        }
    }

    verifiedReceiverUser = cleanId || cleanName
        ? { empId: cleanId, name: cleanName, password: '', isDefaultFromLogin: !isManual }
        : null;
}

function applyDefaultHandoverAndReceiverForShift(shiftType) {
    const activeRec = typeof getActiveDetailRecord === 'function' ? getActiveDetailRecord() : null;
    const normalizedShift = normalizeShiftLabel(
        shiftType ||
        document.getElementById('handoverShiftSelect')?.value ||
        activeRec?.shift_type ||
        ''
    );

    const { handoverOp, receiverOp } = resolveDefaultOperatorsForShift(normalizedShift);

    const recHandoverId = String(activeRec?.handover_emp_id || '').trim();
    const recHandoverName = String(activeRec?.handover_name || '').trim();

    if (recHandoverId || recHandoverName) {
        setHandoverOperatorDisplay(recHandoverId, recHandoverName, false);
    } else if (handoverOp && (handoverOp.empId || handoverOp.name)) {
        setHandoverOperatorDisplay(handoverOp.empId, handoverOp.name, false);
    } else {
        initDefaultHandoverOperatorFromLogin();
    }

    const recReceiverId = String(activeRec?.receiver_emp_id || '').trim();
    const recReceiverName = String(activeRec?.receiver_name || '').trim();

    if (recReceiverId || recReceiverName) {
        setReceiverOperatorDisplay(recReceiverId, recReceiverName, false);
    } else if (receiverOp && (receiverOp.empId || receiverOp.name)) {
        setReceiverOperatorDisplay(receiverOp.empId, receiverOp.name, false);
    }
}
