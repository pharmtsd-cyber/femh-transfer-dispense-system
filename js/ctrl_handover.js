// js/ctrl_handover.js
window.handoverList = [];
let currentHandoverCalcRows = [];
let currentPeriodStartStr = '';
let currentLockedEndStr = '';
let currentPeriodTransactions = [];
let actualQtyDraftMap = {};

let activeViewingHandoverId = null;
let lastRenderedRemarkHandoverId = null;
let verifiedHandoverUser = null; // { empId, name, password, isVerified }
let verifiedReceiverUser = null; // { empId, name, password, isDefaultFromLogin, isVerified }
let handoverOpActiveIdx = -1;
let receiverOpActiveIdx = -1;
let lastVoidOperatorMap = {};
let isHandoverActionBusy = false;

document.addEventListener('DOMContentLoaded', () => {
    bindHandoverFormEvents();
});

function escapeJsSingleQuote(val) {
    return String(val ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'");
}

function setHandoverButtonsDisabled(disabled) {
    ['createHandoverFromListBtn', 'updateToNowHandoverBtn', 'confirmHandoverBtn', 'unlockRehandoverBtn'].forEach(id => {
        const el = document.getElementById(id);
        if (el && disabled) {
            el.disabled = true;
        }
    });
    if (!disabled) {
        syncHandoverCardLockState();
        updateHandoverListDefaultShift();
    }
}

function syncHandoverRemarkField(value = '') {
    const remarkEl = document.getElementById('handoverRemark');
    if (remarkEl) {
        remarkEl.value = String(value ?? '');
    }
}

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
            applyDefaultHandoverAndReceiverForShift(e.target.value, { forceReset: true });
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
            verifiedHandoverUser = { ...u, isVerified: true };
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
            verifiedReceiverUser = { ...u, isDefaultFromLogin: false, isVerified: true };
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

function getSortedValidHandovers() {
    return (window.handoverList || [])
        .filter(r => r && String(r.check_status || '').trim() !== '已作廢')
        .sort((a, b) => {
            const ta = toTaipeiTimeStr(a.created_at || a.locked_end || '');
            const tb = toTaipeiTimeStr(b.created_at || b.locked_end || '');
            if (tb !== ta) return tb.localeCompare(ta);
            return String(b.id || '').localeCompare(String(a.id || ''));
        });
}

function getLatestValidHandover() {
    const validList = getSortedValidHandovers();
    return validList.length ? validList[0] : null;
}

function getTodayValidHandovers() {
    const todayPrefix = nowTaipeiStr().substring(0, 10);
    return getSortedValidHandovers().filter(r => {
        const recDate = toTaipeiTimeStr(r.locked_end || r.created_at || '').substring(0, 10);
        return recDate === todayPrefix;
    });
}

function isViewingLatestValidRecord(record) {
    const latestValid = getLatestValidHandover();
    if (!record || !latestValid) return false;
    return String(record.id) === String(latestValid.id);
}

function getActiveDetailRecord() {
    const validList = getSortedValidHandovers();
    const allList = window.handoverList || [];

    if (activeViewingHandoverId) {
        const foundValid = validList.find(r => String(r.id) === String(activeViewingHandoverId));
        if (foundValid) return foundValid;
        const foundAny = allList.find(r => String(r.id) === String(activeViewingHandoverId));
        if (foundAny) return foundAny;
    }

    const pending = getPendingHandover();
    if (pending) {
        activeViewingHandoverId = pending.id;
        return pending;
    }

    const latest = getLatestValidHandover();
    if (latest) {
        activeViewingHandoverId = latest.id;
        return latest;
    }

    return null;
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
    if (displayEl) displayEl.innerText = '尚未選擇（必填，確認時需驗證密碼）';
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
    return getSortedValidHandovers().find(r => r.check_status === '待核對') || null;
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

    lastRenderedRemarkHandoverId = null;
    syncHandoverRemarkField('');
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
        syncHandoverCardLockState({ forceReset: true });
        window.syncKeyHandoverWithHandoverList?.(station, window.handoverList);
        await recalculateHandoverInventory(false);
        renderHandoverHistory();
        await window.refreshHandoverReviewBanner?.();
        await Promise.all([
            window.loadTodayCtrlList?.(),
            window.loadTodayCtrlRetList?.()
        ]);
    } catch (err) {
        console.warn("交接班載入失敗:", err);
    }
};

function evaluateHandoverCycleState() {
    const station = getCurrentStationName();
    const todayPrefix = nowTaipeiStr().substring(0, 10);
    const validList = getSortedValidHandovers();
    const latestValid = validList[0] || null;

    const latestShift = latestValid ? normalizeShiftLabel(latestValid.shift_type) : '';
    const latestDone = Boolean(latestValid && latestValid.check_status === '已完成');
    const latestPending = Boolean(latestValid && latestValid.check_status === '待核對');
    const latestDate = latestValid ? toTaipeiTimeStr(latestValid.locked_end || latestValid.created_at || '').substring(0, 10) : '';

    const todayValidList = getTodayValidHandovers();
    const todayShiftSet = new Set(todayValidList.map(r => normalizeShiftLabel(r.shift_type)));

    const isKeyStation = station === '門診藥局' || station === '住院藥局';
    const keyList = station === '門診藥局' ? (window.keyHandoverOpdList || []) : (window.keyHandoverIpdList || []);
    const latestKeyRec = keyList[0] || null;
    const hasKeyCustodianDone = Boolean(latestKeyRec && latestKeyRec.custodian_done);
    const isKeyLocked = isKeyStation && typeof window.evaluateKeyLockForStation === 'function'
        ? Boolean(window.evaluateKeyLockForStation(station))
        : false;

    const isDispenseReturnOpen = Boolean(
        latestValid &&
        !(latestShift === '關門班' && latestDone) &&
        validList.some(r => normalizeShiftLabel(r.shift_type) === '開門班' && r.check_status === '已完成')
    );

    let recommendedShift = '開門班';
    let canCreate = true;
    let blockReason = '';
    let statusHint = '';
    let stepperHtml = '';

    if (!latestValid) {
        recommendedShift = '開門班';
        if (isKeyStation && keyList.length > 0 && !hasKeyCustodianDone) {
            canCreate = false;
            blockReason = '⚠️ 尚未完成鑰匙交接，暫不可新增「開門班」。';
        }
        statusHint = '尚無有效交接紀錄，預設班別為「開門班」（每日各班別最多 1 次）。';
        stepperHtml = isKeyStation
            ? `<span class="text-danger">● 待執行開門班（需先完成鑰匙交接／開門班）</span> ➔ 交接班（選填） ➔ 關門班 ➔ 鑰匙交接 ➔ 隔日開門班`
            : `<span class="text-danger">● 待執行開門班</span> ➔ 交接班（選填） ➔ 關門班 ➔ 隔日開門班`;
    } else if (latestPending) {
        recommendedShift = latestShift || '開門班';
        canCreate = false;
        blockReason = `⚠️ 目前最新一筆（${latestValid.id}｜${latestShift}）為「待核對」狀態，請先點「詳細」完成接班確認或作廢。`;
        statusHint = blockReason;
        stepperHtml = `開門班 ➔ <span class="text-warning text-dark">● ${API.escapeHtml(latestShift)}（待核對中${isDispenseReturnOpen ? '；1-3級管藥調劑／退藥開放中' : ''}）</span> ➔ 關門班 ➔ 鑰匙交接`;
    } else if (latestShift === '開門班' && latestDone) {
        recommendedShift = !todayShiftSet.has('交接班') ? '交接班' : '關門班';
        statusHint = `最新有效紀錄為「開門班（已完成）」，可執行「交接班（選填）」或「關門班」；1-3級管藥調劑／退藥開放中。`;
        stepperHtml = `開門班 (已完成) ➔ <span class="text-primary">● 可執行交接班（選填）／關門班（1-3級管藥調劑／退藥開放中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
    } else if (latestShift === '交接班' && latestDone) {
        recommendedShift = '關門班';
        statusHint = `最新有效紀錄為「交接班（已完成）」，下一步可執行「關門班」；1-3級管藥調劑／退藥開放中。`;
        stepperHtml = `開門班 ➔ 交接班 (已完成) ➔ <span class="text-primary">● 可執行關門班（1-3級管藥調劑／退藥開放中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
    } else if (latestShift === '關門班' && latestDone) {
        recommendedShift = '開門班';
        if (latestDate === todayPrefix) {
            canCreate = false;
            blockReason = `今日（${todayPrefix}）已完成「關門班」交接；若需重新調整請先將該筆關門班作廢，否則請於明日再執行開門班。`;
            statusHint = blockReason;
        } else if (isKeyStation && !hasKeyCustodianDone) {
            canCreate = false;
            blockReason = `⚠️ 前次已完成關門班，需先由急診完成「鑰匙交接」才能新增「開門班」。`;
            statusHint = blockReason;
        } else {
            statusHint = `前次已完成「關門班」，目前可新增「開門班」展開新循環。`;
        }

        if (isKeyStation && !hasKeyCustodianDone) {
            stepperHtml = `開門班 ➔ 關門班 (已完成) ➔ <span class="text-danger">● 待急診完成鑰匙交接（調劑／退藥鎖定）</span> ➔ 隔日開門班`;
        } else if (isKeyStation && isKeyLocked && latestDate === todayPrefix) {
            stepperHtml = `開門班 ➔ 關門班 ➔ 鑰匙交接 (已完成／鎖定中) ➔ <span class="text-primary">● 待隔日開門班解鎖</span>`;
        } else {
            stepperHtml = `開門班 ➔ 關門班 (已完成) ➔ <span class="text-primary">● 可執行開門班（新循環）</span>`;
        }
    }

    if (canCreate && todayShiftSet.has(recommendedShift)) {
        const candidateOrder = latestShift === '開門班'
            ? ['交接班', '關門班', '開門班']
            : ['關門班', '交接班', '開門班'];
        const nextAvail = candidateOrder.find(s => !todayShiftSet.has(s));
        if (nextAvail) {
            recommendedShift = nextAvail;
        } else {
            canCreate = false;
            blockReason = `今日（${todayPrefix}）「開門班、交接班、關門班」各班別已達每日上限（各 1 次）。`;
            statusHint = blockReason;
        }
    }

    return {
        station,
        todayPrefix,
        latestValid,
        latestShift,
        latestDone,
        todayValidList,
        todayShiftSet,
        isDispenseReturnOpen,
        recommendedShift,
        canCreate,
        blockReason,
        statusHint,
        stepperHtml
    };
}

function renderHandoverFlowStepper() {
    const flowEl = document.getElementById('handoverFlowStepper');
    if (!flowEl) return;
    const state = evaluateHandoverCycleState();
    flowEl.innerHTML = `循環進度：${state.stepperHtml}`;
}

function updateHandoverListDefaultShift() {
    const select = document.getElementById('handoverListShiftSelect');
    const hint = document.getElementById('handoverNextShiftHint');
    const createBtn = document.getElementById('createHandoverFromListBtn');
    const state = evaluateHandoverCycleState();
    if (!select) return;

    Array.from(select.options).forEach(opt => {
        const optShift = normalizeShiftLabel(opt.value);
        opt.disabled = state.todayShiftSet.has(optShift);
    });

    select.value = state.recommendedShift;

    const shouldDisable = isHandoverActionBusy || !state.canCreate || Boolean(state.todayShiftSet.has(normalizeShiftLabel(select.value)));
    if (createBtn) {
        createBtn.disabled = shouldDisable;
        createBtn.classList.toggle('disabled', shouldDisable);
    }

    renderHandoverFlowStepper();

    if (hint) {
        if (!state.canCreate && state.blockReason) {
            hint.innerHTML = `<span class="text-danger fw-bold">${API.escapeHtml(state.blockReason)}</span>`;
        } else {
            hint.innerText = `${state.statusHint}（今日已建立班別：${state.todayShiftSet.size ? Array.from(state.todayShiftSet).join('、') : '無'}）`;
        }
    }
}

async function createHandoverAndOpenDetail() {
    if (isHandoverActionBusy) return;
    const station = getCurrentStationName();
    const shiftType = normalizeShiftLabel(document.getElementById('handoverListShiftSelect')?.value || '開門班');
    const loginEmpId = (window.currentUser?.empId || '').trim();
    const loginName = (window.currentUser?.name || '').trim();

    const latestValid = getLatestValidHandover();
    if (latestValid && String(latestValid.check_status || '').trim() === '待核對') {
        activeViewingHandoverId = latestValid.id;
        renderPendingHandoverBox();
        syncHandoverCardLockState({ forceReset: true });
        window.switchTab?.('ctrl-handover');
        return;
    }

    const todayValidList = getTodayValidHandovers();
    const dupToday = todayValidList.find(r => normalizeShiftLabel(r.shift_type) === shiftType);
    if (dupToday) {
        await Swal.fire(
            '今日已建立過此班別',
            `今日（${nowTaipeiStr().substring(0, 10)}）已有「${shiftType}」的有效交接紀錄（${dupToday.id}），每日各班別最多僅能建立一次。`,
            'warning'
        );
        return;
    }

    const { handoverOp } = resolveDefaultOperatorsForShift(shiftType);
    const effectiveHandoverEmpId = (handoverOp?.empId || loginEmpId || '').trim();
    const effectiveHandoverName = (handoverOp?.name || loginName || effectiveHandoverEmpId).trim();

    if (!effectiveHandoverEmpId) {
        await Swal.fire('缺少交班人員', '找不到預設交班人員編或目前登入人員編', 'warning');
        return;
    }

    isHandoverActionBusy = true;
    setHandoverButtonsDisabled(true);
    Swal.fire({
        title: '建立交接班中...',
        text: '正在鎖定統計起迄時間與結存並建立交接紀錄，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const createdAtNow = nowTaipeiStr();
        const todayPrefix = createdAtNow.substring(0, 10);
        const lastCompleted = getLastCompletedHandover();

        const periodStart = lastCompleted
            ? getRecordEffectiveTime(lastCompleted)
            : `${todayPrefix} 00:00:00`;
        const lockedEnd = createdAtNow;

        activeViewingHandoverId = null;
        lastRenderedRemarkHandoverId = null;
        actualQtyDraftMap = {};
        syncHandoverRemarkField('');
        currentPeriodStartStr = periodStart;
        currentLockedEndStr = lockedEnd;

        await recalculateHandoverInventoryWithRange(periodStart, lockedEnd, true, false, true);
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

        const createdId = res?.id || `HO_${Date.now()}`;
        const fallbackPendingRecord = {
            id: createdId,
            station,
            shift_type: shiftType,
            handover_emp_id: effectiveHandoverEmpId,
            handover_name: effectiveHandoverName,
            receiver_emp_id: "",
            receiver_name: "",
            remark: "",
            check_status: "待核對",
            period_start: periodStart,
            locked_end: lockedEnd,
            created_at: createdAtNow,
            snapshot
        };

        let fetchedList = [];
        try {
            fetchedList = await API.get("getHandovers", { station });
        } catch (_) {}

        const listArr = Array.isArray(fetchedList) ? fetchedList : [];
        const hasCreatedInList = listArr.some(r => String(r.id) === String(createdId));
        window.handoverList = hasCreatedInList ? listArr : [fallbackPendingRecord, ...listArr];

        activeViewingHandoverId = createdId;
        lastRenderedRemarkHandoverId = String(createdId);
        syncHandoverRemarkField('');
        verifiedHandoverUser = {
            empId: effectiveHandoverEmpId,
            name: effectiveHandoverName,
            password: '',
            isVerified: false
        };

        updateHandoverListDefaultShift();
        updateHandoverLockAndOptions();
        renderPendingHandoverBox();
        syncHandoverCardLockState({ forceReset: true });
        renderHandoverHistory();
        await window.refreshHandoverReviewBanner?.();

        const detailShiftSel = document.getElementById('handoverShiftSelect');
        if (detailShiftSel) detailShiftSel.value = shiftType;

        Swal.close();
        window.switchTab?.('ctrl-handover');
    } catch (err) {
        await Swal.fire('新增交接班失敗', err.message, 'error');
    } finally {
        isHandoverActionBusy = false;
        setHandoverButtonsDisabled(false);
    }
}

window.openHandoverDetailById = function(handoverId) {
    activeViewingHandoverId = handoverId || null;
    lastRenderedRemarkHandoverId = null;
    window.switchTab?.('ctrl-handover');
};

function canUseCtrlDispenseOrReturn() {
    return evaluateHandoverCycleState().isDispenseReturnOpen;
}

window.canUseCtrlDispenseOrReturn = canUseCtrlDispenseOrReturn;

function updateHandoverLockAndOptions() {
    const state = evaluateHandoverCycleState();
    const isOpenWindow = state.isDispenseReturnOpen;

    window.isCtrlDispenseReturnUnlocked = isOpenWindow;
    window.ctrlSystemStatus = isOpenWindow
        ? 'OPEN'
        : (state.latestShift === '關門班' && state.latestDone ? 'LOCKED_POST' : 'LOCKED_PRE');

    const statusText = document.getElementById('handoverStatusText');
    const boxEl = document.getElementById('handoverCombinedStatusBox');
    if (statusText) {
        statusText.innerText = isOpenWindow
            ? '🟢 開台中（已完成開門班且未完成關門班，1-3級管藥調劑／退藥開放使用；只有最新一筆未作廢紀錄可進來更新）'
            : '🔴 關台中（需完成開門班後才開放 1-3級管藥調劑／退藥；只有最新一筆未作廢紀錄可進來更新）';
    }
    if (boxEl) {
        boxEl.classList.toggle('alert-success', Boolean(isOpenWindow));
        boxEl.classList.toggle('alert-warning', !isOpenWindow);
    }

    window.syncCtrlWorkLockUI?.();

    const activeRec = getActiveDetailRecord();
    const select = document.getElementById('handoverShiftSelect');
    if (select && activeRec) {
        select.value = normalizeShiftLabel(activeRec.shift_type);
    }
}

function renderPendingHandoverBox() {
    const infoEl = document.getElementById('handoverPendingInfo');
    if (!infoEl) return;

    const activeRec = getActiveDetailRecord();
    if (!activeRec) {
        lastRenderedRemarkHandoverId = null;
        syncHandoverRemarkField('');
        infoEl.innerHTML = '目前無交接紀錄。請於「管藥交接班作業」清單上方選擇班別並按「新增」。';
        return;
    }

    const recKey = `${String(activeRec.id)}::${String(activeRec.check_status || '')}`;
    if (lastRenderedRemarkHandoverId !== recKey) {
        lastRenderedRemarkHandoverId = recKey;
        syncHandoverRemarkField(activeRec.remark || '');
    }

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
    const isLatestValid = Boolean(activeRec && isViewingLatestValidRecord(activeRec));
    const canEditLatest = Boolean(activeRec && isLatestValid && activeRec.check_status !== '已完成' && activeRec.check_status !== '已作廢');

    const nowTp = nowTaipeiStr();
    const todayPrefix = nowTp.substring(0, 10);
    const lastCompleted = getLastCompletedHandover();

    const completedEndStart = lastCompleted
        ? getRecordEffectiveTime(lastCompleted)
        : `${todayPrefix} 00:00:00`;

    let periodStart = '';
    let lockedEnd = '';

    if (lockNow && canEditLatest) {
        periodStart = activeRec.period_start ? toTaipeiTimeStr(activeRec.period_start) : completedEndStart;
        lockedEnd = nowTp;
    } else if (activeRec && (activeRec.period_start || activeRec.locked_end)) {
        periodStart = toTaipeiTimeStr(activeRec.period_start || activeRec.created_at || completedEndStart);
        lockedEnd = toTaipeiTimeStr(activeRec.locked_end || activeRec.created_at || periodStart);
    } else {
        periodStart = completedEndStart;
        lockedEnd = nowTp;
    }

    const useSavedSnapshotOnly = Boolean(activeRec && (activeRec.check_status === '已完成' || activeRec.check_status === '已作廢' || !isLatestValid));
    await recalculateHandoverInventoryWithRange(
        periodStart,
        lockedEnd,
        canEditLatest,
        useSavedSnapshotOnly,
        Boolean(lockNow && canEditLatest)
    );
}

async function recalculateHandoverInventoryWithRange(periodStart, lockedEnd, canEditLatest, useSavedSnapshotOnly, syncActualWithBalance = false) {
    const station = getCurrentStationName();
    if (!station) return;

    if (syncActualWithBalance) {
        actualQtyDraftMap = {};
    }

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
                isArchivedSnapshot: true,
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
        const actualQty = syncActualWithBalance
            ? currentBalance
            : (actualQtyDraftMap[inv] !== undefined
                ? Number(actualQtyDraftMap[inv])
                : (savedSnap && savedSnap.actual_qty !== undefined && savedSnap.actual_qty !== null && savedSnap.actual_qty !== ''
                    ? Number(savedSnap.actual_qty)
                    : currentBalance));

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
            isArchivedSnapshot: false,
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
        const invUpper = String(row.inv_code || '').toUpperCase();
        const diffId = `hoDiffBadge_${invUpper}`;
        const theo = Number(row.current_balance ?? 0);
        const act = Number(row.actual_qty ?? theo);
        const diff = act - theo;
        const hasDiff = diff !== 0;

        const netCls = row.period_net_change < 0 ? 'text-danger' : (row.period_net_change > 0 ? 'text-success' : 'text-secondary');
        const netSign = row.period_net_change > 0 ? `+${row.period_net_change}` : `${row.period_net_change}`;
        const subChangeHtml = row.isArchivedSnapshot
            ? `<div class="text-muted" style="font-size:0.72rem;">已封存快照</div>`
            : `<div class="text-muted" style="font-size:0.72rem;">調劑/退：${row.dispense_qty}｜調撥：${row.transfer_qty >= 0 ? '+' + row.transfer_qty : row.transfer_qty}</div>`;

        const diffText = hasDiff ? `差 ${diff > 0 ? '+' + diff : diff}` : '';
        const diffBadgeHtml = `<div id="${API.escapeHtml(diffId)}" class="mt-1 ${hasDiff ? '' : 'hidden'}"><span class="badge bg-warning text-dark">${API.escapeHtml(diffText)}</span></div>`;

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
            <tr id="hoMainRow_${API.escapeHtml(invUpper)}" class="${hasDiff ? 'table-warning' : ''}">
                <td class="fw-bold font-monospace">${API.escapeHtml(row.inv_code)}</td>
                <td class="text-start fw-bold">${API.escapeHtml(row.drug_name)}</td>
                <td class="fw-bold text-secondary">${row.prev_balance}</td>
                <td>
                    <div class="fw-bold ${netCls}">合計 ${netSign}</div>
                    ${subChangeHtml}
                </td>
                <td class="fw-bold text-primary fs-6">${theo}</td>
                <td>
                    <input type="number" class="form-control form-control-sm text-center actual-qty-input ${hasDiff ? 'border-danger fw-bold' : ''}" style="width:76px;margin:0 auto;"
                        value="${act}" ${editable ? '' : 'disabled'}
                        onchange="onActualHandoverQtyChange('${escapeJsSingleQuote(row.inv_code)}', this.value)">
                    ${diffBadgeHtml}
                </td>
                <td>
                    <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="toggleHandoverDetail('${escapeJsSingleQuote(detailId)}')">
                        明細 (${row.txList.length})
                    </button>
                </td>
            </tr>
            <tr id="${API.escapeHtml(detailId)}" class="hidden bg-light">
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
    const cleanNum = isNaN(num) ? 0 : num;
    actualQtyDraftMap[key] = cleanNum;

    const row = currentHandoverCalcRows.find(r => (r.inv_code || '').toUpperCase() === key);
    if (row) {
        row.actual_qty = cleanNum;
    }

    const theo = Number(row?.current_balance ?? 0);
    const diff = cleanNum - theo;
    const mainTr = document.getElementById(`hoMainRow_${key}`);
    const diffBox = document.getElementById(`hoDiffBadge_${key}`);
    const inpEl = mainTr?.querySelector('.actual-qty-input');

    if (mainTr) {
        mainTr.classList.toggle('table-warning', diff !== 0);
    }
    if (inpEl) {
        inpEl.classList.toggle('border-danger', diff !== 0);
        inpEl.classList.toggle('fw-bold', diff !== 0);
    }
    if (diffBox) {
        if (diff !== 0) {
            const sign = diff > 0 ? `+${diff}` : `${diff}`;
            diffBox.innerHTML = `<span class="badge bg-warning text-dark">差 ${API.escapeHtml(sign)}</span>`;
            diffBox.classList.remove('hidden');
        } else {
            diffBox.innerHTML = '';
            diffBox.classList.add('hidden');
        }
    }
};

async function validateHandoverForLock() {
    const shiftType = document.getElementById('handoverShiftSelect')?.value || '';
    const remark = (document.getElementById('handoverRemark')?.value || '').trim();

    if (!verifiedHandoverUser || !verifiedHandoverUser.empId) {
        await Swal.fire('交班資料不完整', '交班作業為必填，請先選擇並驗證交班藥師', 'warning');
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
        await Swal.fire('需填寫備註', '交班人與接班人為同一人時，必須填寫備註說明原因', 'warning');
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

function syncHandoverCardLockState({ forceReset = false } = {}) {
    const activeRec = getActiveDetailRecord();
    const isLatestValid = Boolean(activeRec && isViewingLatestValidRecord(activeRec));
    const isLatestEditable = Boolean(activeRec && isLatestValid && activeRec.check_status !== '已完成' && activeRec.check_status !== '已作廢');
    const isCompleted = Boolean(activeRec && activeRec.check_status === '已完成');
    const isVoid = Boolean(activeRec && activeRec.check_status === '已作廢');
    const canRehandover = isLatestValid && isCompleted;

    const readonlyNotice = document.getElementById('handoverReadonlyNotice');
    if (readonlyNotice) {
        readonlyNotice.classList.toggle('hidden', !activeRec || isLatestValid);
    }

    const updateNowBtn = document.getElementById('updateToNowHandoverBtn');
    const rehandoverBtn = document.getElementById('unlockRehandoverBtn');
    const confirmBtn = document.getElementById('confirmHandoverBtn');
    const shiftSel = document.getElementById('handoverShiftSelect');
    const remarkEl = document.getElementById('handoverRemark');
    const hoInput = document.getElementById('handoverOpSearchInput');
    const hoReset = document.getElementById('handoverResetOpBtn');

    if (shiftSel) shiftSel.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    if (hoInput) hoInput.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    if (hoReset) hoReset.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    if (remarkEl) remarkEl.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    if (updateNowBtn) {
        updateNowBtn.classList.toggle('hidden', !isLatestEditable || isVoid);
        updateNowBtn.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    }
    if (rehandoverBtn) {
        rehandoverBtn.classList.toggle('hidden', !canRehandover);
        rehandoverBtn.disabled = isHandoverActionBusy || !canRehandover;
    }
    if (confirmBtn) confirmBtn.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;

    document.querySelectorAll('.actual-qty-input').forEach(inp => {
        inp.disabled = isHandoverActionBusy || !isLatestEditable || isVoid;
    });

    const currentShiftVal = shiftSel?.value || activeRec?.shift_type || '開門班';
    applyDefaultHandoverAndReceiverForShift(currentShiftVal, { forceReset });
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

async function unlockToRehandover() {
    if (isHandoverActionBusy) return;
    const activeRec = getActiveDetailRecord();
    const latestValid = getLatestValidHandover();
    if (!activeRec || !latestValid || !isViewingLatestValidRecord(activeRec) || activeRec.check_status !== '已完成') {
        await Swal.fire('無法作廢', '僅最新一筆未作廢且已完成的交接紀錄可使用「作廢重新交班」', 'warning');
        return;
    }

    const auth = await promptVoidHandoverWithPharmacist(
        '接班確認誤按或需重新交班',
        '作廢重新交班驗證'
    );
    if (!auth) return;

    isHandoverActionBusy = true;
    setHandoverButtonsDisabled(true);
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
        lastVoidOperatorMap[String(latestValid.id)] = auth.operator_name || window.currentUser?.name || '';
        actualQtyDraftMap = {};
        activeViewingHandoverId = null;
        lastRenderedRemarkHandoverId = null;
        syncHandoverRemarkField('');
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
    } finally {
        isHandoverActionBusy = false;
        setHandoverButtonsDisabled(false);
    }
}

function getShiftBadgeStyleClass(shiftLabel) {
    const s = normalizeShiftLabel(shiftLabel);
    if (s === '開門班') return 'badge bg-success';
    if (s === '交接班') return 'badge bg-primary';
    if (s === '關門班') return 'badge bg-dark';
    return 'badge bg-secondary';
}

function renderHandoverHistory() {
    const tbody = document.getElementById('handoverHistTableBody');
    if (!tbody) return;

    if (!window.handoverList || !window.handoverList.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="text-muted py-4">尚無交接紀錄</td></tr>';
        return;
    }

    const latestValid = getLatestValidHandover();
    const latestValidId = latestValid ? String(latestValid.id) : '';

    tbody.innerHTML = window.handoverList.map((item) => {
        const lockedAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const startAt = toTaipeiTimeStr(item.period_start || item.created_at);
        const endAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const shiftLabel = normalizeShiftLabel(item.shift_type);
        const shiftBadgeCls = getShiftBadgeStyleClass(shiftLabel);

        const isLatestValidRow = Boolean(latestValidId && String(item.id) === latestValidId);
        const isCompleted = item.check_status === '已完成';
        const isVoid = item.check_status === '已作廢';

        const voidReasonText = isVoid
            ? (item.void_reason || item.cancel_reason || item.remark || '-')
            : '-';

        const updatedAtText = (item.updated_at || item.edited_at || item.completed_at)
            ? toTaipeiTimeStr(item.updated_at || item.edited_at || item.completed_at)
            : lockedAt;

        const cachedVoidOp = isVoid ? lastVoidOperatorMap[String(item.id)] : '';
        const updatedByText = cachedVoidOp
            || item.updated_by_name
            || item.void_by_name
            || item.operator_name
            || (isCompleted ? item.receiver_name : item.handover_name)
            || '-';

        const badgeCls = isCompleted
            ? 'bg-success'
            : (isVoid ? 'bg-secondary' : 'bg-warning text-dark');

        const safeIdJs = escapeJsSingleQuote(item.id);
        let actionButtonsHtml = `<button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="openHandoverDetailById('${safeIdJs}')">詳細</button>`;

        if (shiftLabel === '關門班' && !isVoid) {
            actionButtonsHtml += `<button type="button" class="btn btn-sm btn-outline-dark me-1" onclick="printCloseHandoverPdfReport('${safeIdJs}')">PDF</button>`;
        }

        if (isLatestValidRow && !isVoid && !isCompleted) {
            actionButtonsHtml += `<button type="button" class="btn btn-sm btn-outline-danger" onclick="voidHandover('${safeIdJs}')">作廢</button>`;
        }

        return `
            <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace small">${API.escapeHtml(lockedAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(startAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(endAt)}</td>
                <td><span class="${shiftBadgeCls}">${API.escapeHtml(shiftLabel)}</span></td>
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

function resolveOpeningBalanceAtMidnight(invUpper, targetDate, recSnapMap, allHandovers) {
    const dayStartBoundary = `${targetDate} 00:00:00`;

    // 尋找當日 00:00:00 以前最新一筆「已完成」交接單的結存
    const priorCompleted = (allHandovers || [])
        .filter(h => {
            if (!h || String(h.check_status || '').trim() !== '已完成') return false;
            const eff = toTaipeiTimeStr(h.locked_end || h.completed_at || h.created_at || '');
            return eff && eff < dayStartBoundary;
        })
        .sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));

    if (priorCompleted.length > 0 && Array.isArray(priorCompleted[0].snapshot)) {
        const found = priorCompleted[0].snapshot.find(
            s => String(s.inv_code || '').trim().toUpperCase() === invUpper
        );
        if (found) {
            return Number(found.actual_qty ?? found.theoretical_qty ?? found.prev_balance ?? 0);
        }
    }

    // 若無更早的已完成交接單，退回該筆紀錄快照中的前班結存（或 0）
    const recSnap = recSnapMap.get(invUpper);
    if (recSnap && recSnap.prev_balance !== undefined && recSnap.prev_balance !== null && recSnap.prev_balance !== '') {
        return Number(recSnap.prev_balance);
    }
    return 0;
}

window.printCloseHandoverPdfReport = async function(handoverId) {
    const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
    if (!rec) {
        await Swal.fire('找不到紀錄', '查無此筆關門班交接紀錄', 'warning');
        return;
    }

    const station = String(rec.station || getCurrentStationName() || '').trim();
    const refTimeStr = toTaipeiTimeStr(rec.locked_end || rec.period_start || rec.created_at) || nowTaipeiStr();
    const targetDate = refTimeStr.substring(0, 10);
    const dayStartStr = `${targetDate} 00:00:00`;
    const dayEndStr = `${targetDate} 23:59:59`;

    let txRows = [];
    try {
        const res = await API.get('getTransactions', {
            startDate: targetDate,
            endDate: targetDate,
            category: '全部',
            isCtrl: '1'
        });
        txRows = (Array.isArray(res) ? res : [])
            .filter(t => {
                if (t.record_status === '已作廢') return false;
                const ts = toTaipeiTimeStr(t.created_at);
                if (!ts || ts < dayStartStr || ts > dayEndStr) return false;
                if (t.record_category === '調劑') return (t.station || '').trim() === station;
                if (t.record_category === '調撥') {
                    return (t.out_dept || '').trim() === station || (t.in_dept || '').trim() === station;
                }
                return false;
            })
            .sort((a, b) => toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at)));
    } catch (_) {
        txRows = [];
    }

    const recSnapMap = new Map();
    if (Array.isArray(rec.snapshot)) {
        rec.snapshot.forEach(s => {
            recSnapMap.set(String(s.inv_code || '').trim().toUpperCase(), s);
        });
    }

    const drugList = (window.ctrlDrugDB || []).length
        ? window.ctrlDrugDB
        : Array.from(recSnapMap.values());

    const esc = (v) => String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const summaryRowsHtml = drugList.map((d, idx) => {
        const inv = String(d.inv_code || '').trim();
        const invUpper = inv.toUpperCase();
        const s = recSnapMap.get(invUpper) || {};

        const prevQty = resolveOpeningBalanceAtMidnight(invUpper, targetDate, recSnapMap, window.handoverList || []);
        const drugTx = txRows.filter(t => String(t.inv_code || '').trim().toUpperCase() === invUpper);

        let transferOutQty = 0; // 本日出庫(調撥)
        let transferInQty = 0;  // 本日入庫(調撥)
        let dispenseOutQty = 0; // 本日出庫(調劑)
        let returnInQty = 0;    // 本日入庫(退藥)

        drugTx.forEach(t => {
            const absQ = Math.abs(Number(t.quantity || 0));
            const cat = String(t.record_category || '').trim();
            if (cat === '調撥') {
                const outD = String(t.out_dept || '').trim();
                const inD = String(t.in_dept || '').trim();
                if (outD === station && inD !== station) {
                    transferOutQty += absQ;
                } else if (inD === station && outD !== station) {
                    transferInQty += absQ;
                }
            } else if (cat === '調劑') {
                const rawQ = Number(t.quantity || 0);
                const isReturn = String(t.action_type || '').includes('退藥') || rawQ > 0;
                if (isReturn) {
                    returnInQty += absQ;
                } else {
                    dispenseOutQty += absQ;
                }
            }
        });

        const closingQty = prevQty + transferInQty + returnInQty - transferOutQty - dispenseOutQty;
        const hasActual = s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '';
        const actualQty = hasActual ? Number(s.actual_qty) : closingQty;

        return `
            <tr>
                <td>${idx + 1}</td>
                <td class="mono">${esc(inv)}</td>
                <td class="mono">${esc(d.price_code || s.price_code || '-')}</td>
                <td class="left bold">${esc(d.drug_name || s.drug_name || '')}</td>
                <td class="right">${prevQty}</td>
                <td class="right ${transferOutQty > 0 ? 'out-val' : ''}">${transferOutQty}</td>
                <td class="right ${transferInQty > 0 ? 'in-val' : ''}">${transferInQty}</td>
                <td class="right ${dispenseOutQty > 0 ? 'out-val' : ''}">${dispenseOutQty}</td>
                <td class="right ${returnInQty > 0 ? 'in-val' : ''}">${returnInQty}</td>
                <td class="right bold">${closingQty}</td>
                <td class="right bold">${actualQty}</td>
            </tr>
        `;
    }).join('');

    const detailRowsHtml = txRows.length
        ? txRows.map((t, idx) => {
            const tpTime = toTaipeiTimeStr(t.created_at);
            const cat = String(t.record_category || '').trim();
            const rawQ = Number(t.quantity || 0);
            const absQ = Math.abs(rawQ);
            const isReturn = cat === '調劑' && (String(t.action_type || '').includes('退藥') || rawQ > 0);
            const isTransferOut = cat === '調撥' && String(t.out_dept || '').trim() === station;
            const isTransferIn = cat === '調撥' && String(t.in_dept || '').trim() === station;

            let outDisp = '';
            let inDisp = '';
            if (cat === '調劑') {
                if (isReturn) inDisp = absQ;
                else outDisp = absQ;
            } else if (cat === '調撥') {
                if (isTransferOut) outDisp = absQ;
                if (isTransferIn) inDisp = absQ;
            }

            const workLabel = cat === '調撥'
                ? (t.action_type || '調撥')
                : (t.action_type || (isReturn ? '退藥' : '調劑'));

            const dispenseNo = isReturn ? '' : (t.prescribe_no || '');
            const returnNo = isReturn ? (t.return_no || t.prescribe_no || '') : (t.return_no || '');
            const balVal = (t.balance_after !== null && t.balance_after !== undefined && t.balance_after !== '')
                ? String(t.balance_after)
                : '-';
            const revStatus = (t.sap_status || '').trim() || '待處理';
            const noteVal = (t.sap_reason || t.remark || '').trim() || '-';

            return `
                <tr>
                    <td>${idx + 1}</td>
                    <td class="mono">${esc(tpTime)}</td>
                    <td>${esc(workLabel)}</td>
                    <td>${esc(t.operator_name || '-')}</td>
                    <td class="mono">${esc(t.inv_code || '')}</td>
                    <td class="left">${esc(t.drug_name || '')}</td>
                    <td class="mono">${esc(dispenseNo || '-')}</td>
                    <td class="mono">${esc(returnNo || '-')}</td>
                    <td class="mono">${esc(t.patient_no || '-')}</td>
                    <td>${esc(t.out_dept || '-')}</td>
                    <td>${esc(t.in_dept || '-')}</td>
                    <td class="right ${outDisp !== '' ? 'out-val' : ''}">${outDisp !== '' ? outDisp : '-'}</td>
                    <td class="right ${inDisp !== '' ? 'in-val' : ''}">${inDisp !== '' ? inDisp : '-'}</td>
                    <td class="right bold">${esc(balVal)}</td>
                    <td>${esc(revStatus)}</td>
                    <td class="left small-tx">${esc(noteVal)}</td>
                </tr>
            `;
        }).join('')
        : '<tr><td colspan="16" style="text-align:center;padding:12px;color:#555;">當日無正常調劑／退藥／調撥異動明細</td></tr>';

    const htmlDoc = `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<title>${esc(station)} 管制藥品結存報表 - ${esc(targetDate)}</title>
<style>
  @page { size: A4 landscape; margin: 9mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft JhengHei", "PingFang TC", sans-serif; color: #111; margin: 0; padding: 0; font-size: 9.5pt; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 6px; margin-bottom: 10px; gap: 12px; }
  .title { font-size: 14.5pt; font-weight: 700; margin: 0 0 4px 0; }
  .meta { font-size: 8.8pt; color: #222; line-height: 1.5; }
  .sign-box { border: 1.5px solid #222; padding: 4px 12px; min-width: 128px; height: 54px; display: flex; flex-direction: column; justify-content: space-between; font-size: 8.5pt; }
  .sign-title { font-weight: 700; text-align: center; border-bottom: 1px dashed #888; padding-bottom: 2px; }
  .section-title { font-size: 10.5pt; font-weight: 700; margin: 8px 0 5px 0; padding-left: 6px; border-left: 4px solid #333; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; word-break: break-word; }
  th, td { border: 1px solid #444; padding: 3px 4px; font-size: 8pt; line-height: 1.25; vertical-align: middle; }
  th { background: #f2f2f2; font-weight: 700; text-align: center; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  .mono { font-family: Consolas, monospace; text-align: center; }
  .left { text-align: left; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .out-val { color: #b91c1c; font-weight: 700; }
  .in-val { color: #15803d; font-weight: 700; }
  .small-tx { font-size: 7.5pt; color: #222; }
  .page-break { page-break-before: always; break-before: page; margin-top: 12px; }
  @media print {
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom:8px;text-align:right;">
    <button onclick="window.print()" style="padding:6px 14px;font-size:10pt;cursor:pointer;">列印 / 另存 PDF</button>
  </div>

  <!-- 第一頁／頁籤：結存總表 -->
  <div class="header">
    <div>
      <h1 class="title">亞東紀念醫院 藥學部｜${esc(station)} 管制藥品結存報表</h1>
      <div class="meta">
        <div>統計區間：<strong>${esc(dayStartStr)}</strong> ～ <strong>${esc(dayEndStr)}</strong></div>
        <div>交班藥師：<strong>${esc(rec.handover_name || '-')}</strong> ｜ 接班藥師：<strong>${esc(rec.receiver_name || '-')}</strong></div>
      </div>
    </div>
    <div class="sign-box">
      <div class="sign-title">接班藥師蓋章</div>
      <div></div>
    </div>
  </div>

  <div class="section-title">一、管制藥品結存彙總（前班結存基準：${esc(dayStartStr)}）</div>
  <table>
    <thead>
      <tr>
        <th style="width:4%;">序</th>
        <th style="width:9%;">藥品代碼</th>
        <th style="width:9%;">批價代碼</th>
        <th style="width:24%;">管制藥品名稱</th>
        <th style="width:7%;">前班結存</th>
        <th style="width:8%;">本日出庫<br>(調撥)</th>
        <th style="width:8%;">本日入庫<br>(調撥)</th>
        <th style="width:8%;">本日出庫<br>(調劑)</th>
        <th style="width:8%;">本日入庫<br>(退藥)</th>
        <th style="width:8%;">當班結存</th>
        <th style="width:7%;">實體點交</th>
      </tr>
    </thead>
    <tbody>
      ${summaryRowsHtml || '<tr><td colspan="11" style="text-align:center;">無管制藥品資料</td></tr>'}
    </tbody>
  </table>

  <!-- 第二頁／頁籤：調劑明細 -->
  <div class="page-break">
    <div class="header">
      <div>
        <h1 class="title">亞東紀念醫院 藥學部｜${esc(station)} 管制藥品調劑／異動明細</h1>
        <div class="meta">
          <div>統計區間：<strong>${esc(dayStartStr)}</strong> ～ <strong>${esc(dayEndStr)}</strong>（不含已作廢紀錄，依時間由小至大）</div>
          <div>交班藥師：<strong>${esc(rec.handover_name || '-')}</strong> ｜ 接班藥師：<strong>${esc(rec.receiver_name || '-')}</strong></div>
        </div>
      </div>
      <div class="sign-box">
        <div class="sign-title">接班藥師蓋章</div>
        <div></div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:3.5%;">序</th>
          <th style="width:10.5%;">時間</th>
          <th style="width:7.5%;">工作項目</th>
          <th style="width:6.5%;">藥師姓名</th>
          <th style="width:7.5%;">藥品代碼</th>
          <th style="width:17.5%;">藥品名稱</th>
          <th style="width:6.5%;">領藥號</th>
          <th style="width:6.5%;">退藥號</th>
          <th style="width:6.5%;">病歷號</th>
          <th style="width:6.5%;">撥出單位</th>
          <th style="width:6.5%;">撥入單位</th>
          <th style="width:4.5%;">支出<br>數量</th>
          <th style="width:4.5%;">收入<br>數量</th>
          <th style="width:5%;">結存量</th>
          <th style="width:5.5%;">覆核<br>狀態</th>
          <th style="width:7.5%;">備註</th>
        </tr>
      </thead>
      <tbody>
        ${detailRowsHtml}
      </tbody>
    </table>
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => { window.print(); }, 200);
    });
  </script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) {
        await Swal.fire('無法開啟視窗', '請允許瀏覽器開啟彈出視窗以產生 PDF 報表', 'warning');
        return;
    }
    win.document.open();
    win.document.write(htmlDoc);
    win.document.close();
};

window.voidHandover = async function(id) {
    if (isHandoverActionBusy) return;
    const latestValid = getLatestValidHandover();
    if (!latestValid || String(latestValid.id) !== String(id)) {
        await Swal.fire('無法作廢', '僅最新一筆未作廢的交接紀錄可執行作廢', 'warning');
        return;
    }
    if (latestValid.check_status === '已完成') {
        await Swal.fire('無法作廢', '已完成交班的紀錄不可直接作廢，請於詳細頁使用「作廢重新交班」', 'warning');
        return;
    }

    const auth = await promptVoidHandoverWithPharmacist('輸入錯誤', '作廢交接紀錄驗證');
    if (!auth) return;

    isHandoverActionBusy = true;
    setHandoverButtonsDisabled(true);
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
        lastVoidOperatorMap[String(id)] = auth.operator_name || window.currentUser?.name || '';
        actualQtyDraftMap = {};
        activeViewingHandoverId = null;
        lastRenderedRemarkHandoverId = null;
        syncHandoverRemarkField('');
        await window.fetchHandoverHistoryFromDB();
        await Swal.fire({
            icon: 'success',
            title: '已完成作廢',
            timer: 1200,
            showConfirmButton: false
        });
    } catch (err) {
        await Swal.fire('作廢失敗', err.message, 'error');
    } finally {
        isHandoverActionBusy = false;
        setHandoverButtonsDisabled(false);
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

function getHandoverDiscrepancyItems() {
    return (currentHandoverCalcRows || [])
        .map(row => {
            const theo = Number(row.current_balance ?? 0);
            const act = Number(row.actual_qty ?? theo);
            const diff = act - theo;
            return diff !== 0 ? { ...row, theo, act, diff } : null;
        })
        .filter(Boolean);
}

async function ensureRemarkWhenBalanceDiffers(remarkText) {
    const diffs = getHandoverDiscrepancyItems();
    if (!diffs.length) return true;

    const cleanRemark = String(remarkText || '').trim();
    if (cleanRemark) return true;

    const sampleText = diffs
        .slice(0, 5)
        .map(d => `${d.inv_code}（結存 ${d.theo}／點交 ${d.act}，差 ${d.diff > 0 ? '+' + d.diff : d.diff}）`)
        .join('、');

    await Swal.fire({
        icon: 'warning',
        title: '實體點交與當班結存不符',
        html: `<div class="text-start small">偵測到 ${diffs.length} 項品項有差異（${API.escapeHtml(sampleText)}），請先於「備註」填寫差異原因說明後再執行。</div>`
    });
    document.getElementById('handoverRemark')?.focus();
    return false;
}

async function updateHandoverToCurrentTime() {
    if (isHandoverActionBusy) return;
    const targetRec = getActiveDetailRecord() || getPendingHandover() || getLatestValidHandover();
    const handoverId = String(targetRec?.id || '').trim();

    if (!handoverId || !isViewingLatestValidRecord(targetRec) || targetRec.check_status === '已完成' || targetRec.check_status === '已作廢') {
        await Swal.fire('無法更新', '僅最新一筆未完成且未作廢的交接紀錄可更新至目前時間', 'warning');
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
                password: '',
                isVerified: false
            };
        }
    }

    const form = await validateHandoverForLock();
    if (!form) return;
    if (!(await ensureRemarkWhenBalanceDiffers(form.remark))) return;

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

    isHandoverActionBusy = true;
    setHandoverButtonsDisabled(true);
    Swal.fire({
        title: '更新至目前時間中...',
        text: '正在依目前台灣時間重新計算結存與寫入交接單，請稍候',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        activeViewingHandoverId = handoverId;
        await recalculateHandoverInventory(true);

        const snapshot = buildSnapshotPayload();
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
        lastRenderedRemarkHandoverId = null;
        await window.fetchHandoverHistoryFromDB();
        await window.refreshHandoverReviewBanner?.();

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
    } finally {
        isHandoverActionBusy = false;
        setHandoverButtonsDisabled(false);
    }
}

async function handleConfirmHandoverClick() {
    if (isHandoverActionBusy) return;
    let activeRec = typeof getActiveDetailRecord === 'function' ? getActiveDetailRecord() : null;

    if ((!activeRec || activeRec.check_status !== '待核對') && typeof getPendingHandover === 'function') {
        const pendingRec = getPendingHandover();
        if (pendingRec) {
            activeRec = pendingRec;
            activeViewingHandoverId = pendingRec.id;
        }
    }

    const station = getCurrentStationName();
    const shiftType = normalizeShiftLabel(
        document.getElementById('handoverShiftSelect')?.value || activeRec?.shift_type || '開門班'
    );
    const remark = (document.getElementById('handoverRemark')?.value || '').trim();

    if (!(await ensureRemarkWhenBalanceDiffers(remark))) {
        return;
    }

    const handoverEmpId = String(
        verifiedHandoverUser?.empId ||
        window.selectedHandoverOperator?.empId ||
        activeRec?.handover_emp_id ||
        window.currentUser?.empId ||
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

    if (activeRec && String(activeRec.check_status || '').trim() !== '待核對') {
        await Swal.fire('無法封存', `目前交接單狀態為「${activeRec.check_status}」，僅待核對單據可執行接班確認`, 'warning');
        return;
    }

    const receiverPassword = await promptReceiverPasswordForConfirm(receiverEmpId, receiverName);
    if (!receiverPassword) return;

    isHandoverActionBusy = true;
    setHandoverButtonsDisabled(true);
    Swal.fire({
        title: '接班確認封存中...',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        if (!currentPeriodStartStr || !currentLockedEndStr) {
            await recalculateHandoverInventory(false);
        }
        const snapshot = buildSnapshotPayload();
        const periodStart = currentPeriodStartStr || activeRec?.period_start || `${nowTaipeiStr().substring(0, 10)} 00:00:00`;
        const lockedEnd = currentLockedEndStr || activeRec?.locked_end || nowTaipeiStr();

        let targetId = activeRec?.id ? String(activeRec.id).trim() : '';
        if (!targetId) {
            const createRes = await API.post('createHandover', {
                station,
                shift_type: shiftType,
                handover_emp_id: handoverEmpId,
                receiver_emp_id: '',
                receiver_password: '',
                remark: '',
                period_start: periodStart,
                locked_end: lockedEnd,
                skip_password_check: true,
                snapshot
            });
            targetId = String(createRes?.id || '').trim();
            if (!targetId) {
                throw new Error('建立待核對交接單失敗，未取得單號');
            }
            activeViewingHandoverId = targetId;
        }

        await API.post('confirmHandover', {
            id: targetId,
            shift_type: shiftType,
            handover_emp_id: handoverEmpId,
            receiver_emp_id: receiverEmpId,
            receiver_password: receiverPassword,
            remark,
            period_start: periodStart,
            locked_end: lockedEnd,
            snapshot
        });

        actualQtyDraftMap = {};
        activeViewingHandoverId = targetId;
        lastRenderedRemarkHandoverId = null;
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
    } finally {
        isHandoverActionBusy = false;
        setHandoverButtonsDisabled(false);
    }
}

function getLatestValidCloseHandover() {
    const closeList = getSortedValidHandovers().filter(
        r => normalizeShiftLabel(r.shift_type) === '關門班'
    );
    return closeList.length ? closeList[0] : null;
}

function getLatestValidHandoverReceiver() {
    const validList = getSortedValidHandovers();
    if (!validList.length) return null;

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
    setHandoverOperatorDisplay(loginEmpId, loginName, false, false);
}

function setHandoverOperatorDisplay(empId, name, isManual = false, isVerified = false) {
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
            hintEl.innerText = isVerified
                ? `已驗證：${displayText}`
                : (isManual
                    ? `已指定交班藥師：${displayText}（可修改或重置）`
                    : `預設交班藥師：${displayText}（可修改或重置）`);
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
            password: verifiedHandoverUser?.empId === cleanId ? (verifiedHandoverUser?.password || '') : '',
            isVerified: Boolean(isVerified)
        };
        window.selectedHandoverOperator = { empId: cleanId, name: cleanName, isManual };
    } else {
        verifiedHandoverUser = null;
        window.selectedHandoverOperator = null;
    }
}

function setReceiverOperatorDisplay(empId, name, isManual = false, isVerified = false) {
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
            hintEl.innerText = '尚未選擇（必填，確認時需驗證密碼）';
        } else {
            hintEl.innerText = isVerified
                ? `已驗證：${displayText}`
                : (isManual
                    ? `已選接班藥師：${displayText}`
                    : `預設接班藥師：${displayText}（可修改或重置）`);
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
        ? {
            empId: cleanId,
            name: cleanName,
            password: verifiedReceiverUser?.empId === cleanId ? (verifiedReceiverUser?.password || '') : '',
            isDefaultFromLogin: !isManual,
            isVerified: Boolean(isVerified)
        }
        : null;
}

function applyDefaultHandoverAndReceiverForShift(shiftType, { forceReset = false } = {}) {
    if (!forceReset && (verifiedHandoverUser?.isVerified || verifiedReceiverUser?.isVerified)) {
        return;
    }

    const activeRec = getActiveDetailRecord();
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
        setHandoverOperatorDisplay(recHandoverId, recHandoverName, false, false);
    } else if (handoverOp && (handoverOp.empId || handoverOp.name)) {
        setHandoverOperatorDisplay(handoverOp.empId, handoverOp.name, false, false);
    } else {
        initDefaultHandoverOperatorFromLogin();
    }

    const recReceiverId = String(activeRec?.receiver_emp_id || '').trim();
    const recReceiverName = String(activeRec?.receiver_name || '').trim();

    if (recReceiverId || recReceiverName) {
        setReceiverOperatorDisplay(recReceiverId, recReceiverName, true, false);
    } else if (receiverOp && (receiverOp.empId || receiverOp.name)) {
        setReceiverOperatorDisplay(receiverOp.empId, receiverOp.name, false, false);
    }
}
