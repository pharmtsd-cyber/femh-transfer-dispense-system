// js/ctrl_handover.js
(function () {
    window.handoverList = [];
    let currentHandoverCalcRows = [];
    let currentPeriodStartStr = '';
    let currentLockedEndStr = '';
    let actualQtyDraftMap = {};
    let abnormalHandoverReasonMap = {};
    let lastVoidOperatorMap = {};
    let isHandoverActionBusy = false;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTaipeiDateStrByOffset(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
        const str = String(raw).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
            const d = new Date(str);
            if (!isNaN(d.getTime())) {
                return new Date(d.getTime() + 8 * 3600 * 1000)
                    .toISOString()
                    .replace('T', ' ')
                    .substring(0, 19);
            }
        }
        const matchLocal = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
        if (matchLocal) return `${matchLocal[1]} ${matchLocal[2]}`;
        return str.replace('T', ' ').substring(0, 19);
    }

    function nowTaipeiStr() {
        return new Date(Date.now() + 8 * 3600 * 1000)
            .toISOString()
            .replace('T', ' ')
            .substring(0, 19);
    }

    function toDateTimeLocalValue(taipeiStr) {
        const norm = toTaipeiTimeStr(taipeiStr || nowTaipeiStr());
        const m = norm.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?/);
        return m ? `${m[1]}T${m[2]}` : nowTaipeiStr().substring(0, 16).replace(' ', 'T');
    }

    function fromDateTimeLocalValue(localVal) {
        const s = String(localVal || '').trim();
        if (!s) return '';
        const clean = s.replace('T', ' ');
        if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(clean)) return `${clean}:00`;
        if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(clean)) return clean;
        return toTaipeiTimeStr(clean);
    }

    function getCurrentStationName() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function getCurrentLoginUser() {
        const empId = String(window.currentUser?.empId || window.currentUser?.user_id || '').trim();
        const name = String(window.currentUser?.name || '').trim();
        return empId ? { empId, name: name || empId } : null;
    }

    function normalizeShiftLabel(rawShift) {
        const s = String(rawShift || '').trim();
        if (s === '開門班' || s === '開台交接') return '開門班';
        if (s === '交接班' || s === '換班交接') return '交接班';
        if (s === '關門班' || s === '當日結算交接') return '關門班';
        return s || '開門班';
    }

    function getAllowedShiftsForStation(stationName = '') {
        const st = String(stationName || getCurrentStationName() || '').trim();
        return st === '住院藥局'
            ? ['開門班', '關門班']
            : ['開門班', '交接班', '關門班'];
    }

    window.syncHandoverShiftOptionsForStation = function (preferredShift = '') {
        const allowed = getAllowedShiftsForStation();
        const sel = document.getElementById('handoverListShiftSelect');
        if (!sel) return;
        const candidate = normalizeShiftLabel(preferredShift || sel.value || '開門班');
        const fallbackShift = allowed.includes(candidate) ? candidate : allowed[0];
        sel.innerHTML = allowed
            .map(sh => `<option value="${API.escapeHtml(sh)}">${API.escapeHtml(sh)}</option>`)
            .join('');
        sel.value = fallbackShift;
    };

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
        const list = getSortedValidHandovers();
        return list.length ? list[0] : null;
    }

    function getPendingHandover() {
        return getSortedValidHandovers().find(r => String(r.check_status || '').trim() === '待核對') || null;
    }

    function getTodayValidHandovers() {
        const todayPrefix = nowTaipeiStr().substring(0, 10);
        return getSortedValidHandovers().filter(r => {
            const recDate = toTaipeiTimeStr(r.locked_end || r.created_at || '').substring(0, 10);
            return recDate === todayPrefix;
        });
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

    function findPreviousValidReceiver(station = '', excludeHandoverId = '') {
        const st = String(station || getCurrentStationName() || '').trim();
        const validPrev = (window.handoverList || [])
            .filter(h => {
                if (!h) return false;
                if (excludeHandoverId && String(h.id) === String(excludeHandoverId)) return false;
                if (String(h.check_status || '').trim() === '已作廢') return false;
                if (st && h.station && String(h.station).trim() !== st) return false;
                return Boolean(String(h.receiver_emp_id || h.receiver_name || '').trim());
            })
            .sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));

        if (!validPrev.length) return null;
        const top = validPrev[0];
        let empId = String(top.receiver_emp_id || '').trim();
        const name = String(top.receiver_name || '').trim();
        if (!empId && name && Array.isArray(window.realUserDB)) {
            const matched = window.realUserDB.find(u => String(u.name || '').trim() === name);
            if (matched) empId = String(matched.user_id || '').trim();
        }
        return (empId || name) ? { empId, name: name || empId } : null;
    }

    function resolveDefaultHandoverFromUser(station = '', excludeHandoverId = '') {
        const loginUser = getCurrentLoginUser();
        const prevReceiver = findPreviousValidReceiver(station, excludeHandoverId);
        return prevReceiver || (loginUser ? { ...loginUser } : null);
    }

    function resolveDefaultHandoverToUser() {
        const loginUser = getCurrentLoginUser();
        return loginUser ? { ...loginUser } : null;
    }

    function extractAbnormalHandoverReason(item) {
        if (!item) return '';
        const direct = String(
            item.abnormal_handover_reason ||
            item.abnormal_reason ||
            item.handover_abnormal_reason ||
            ''
        ).trim();
        if (direct) return direct;

        if (Array.isArray(item.snapshot)) {
            const notes = [];
            item.snapshot.forEach(s => {
                if (!s) return;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== ''
                    ? Number(s.actual_qty)
                    : theo;
                const rsn = String(s.abnormal_reason || '').trim();
                if (act !== theo && rsn) {
                    notes.push(`${s.inv_code || ''}：${rsn}`);
                }
            });
            if (notes.length) return notes.join('；');
        }
        return '';
    }

    async function persistHandoverStaffChange(rec, nextFrom, nextTo) {
        const station = String(rec.station || getCurrentStationName() || '').trim();
        const fromEmpId = String(nextFrom?.empId || '').trim();
        const toEmpId = String(nextTo?.empId || '').trim();
        if (!fromEmpId) {
            await Swal.fire('缺少交班人', '交班人員編不可為空', 'warning');
            return false;
        }

        await API.post('upsertPendingHandover', {
            id: rec.id,
            station,
            shift_type: normalizeShiftLabel(rec.shift_type),
            handover_emp_id: fromEmpId,
            receiver_emp_id: toEmpId,
            remark: rec.remark || '',
            period_start: toTaipeiTimeStr(rec.period_start || rec.created_at),
            locked_end: toTaipeiTimeStr(rec.locked_end || rec.created_at),
            snapshot: Array.isArray(rec.snapshot) ? rec.snapshot : []
        });

        await window.fetchHandoverHistoryFromDB();
        return true;
    }

    async function promptVerifyUserByPassword(modalTitle, labelText) {
        if (typeof Swal === 'undefined') return null;

        const res = await Swal.fire({
            title: modalTitle,
            html: `
                <div class="text-start small text-muted mb-2">${API.escapeHtml(labelText)}：請輸入欲取代人員的員工編號與密碼</div>
                <div class="text-start mb-2">
                    <label for="swalVerifyStaffEmpId" class="form-label small fw-bold mb-1">員工編號</label>
                    <input type="text" id="swalVerifyStaffEmpId" class="form-control form-control-sm font-monospace" placeholder="請輸入員工編號" autocomplete="off">
                </div>
                <div class="text-start">
                    <label for="swalVerifyStaffPassword" class="form-label small fw-bold mb-1">密碼</label>
                    <input type="password" id="swalVerifyStaffPassword" class="form-control form-control-sm" placeholder="請輸入密碼" autocomplete="new-password">
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '驗證並取代',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd',
            didOpen: () => {
                const idInp = document.getElementById('swalVerifyStaffEmpId');
                const pwInp = document.getElementById('swalVerifyStaffPassword');
                idInp?.focus();
                const onEnter = (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        Swal.clickConfirm();
                    }
                };
                idInp?.addEventListener('keydown', onEnter);
                pwInp?.addEventListener('keydown', onEnter);
            },
            preConfirm: async () => {
                const empId = String(document.getElementById('swalVerifyStaffEmpId')?.value || '').trim();
                const password = String(document.getElementById('swalVerifyStaffPassword')?.value || '');
                if (!empId) {
                    Swal.showValidationMessage('請輸入員工編號');
                    return false;
                }
                if (!password) {
                    Swal.showValidationMessage('請輸入密碼');
                    return false;
                }
                try {
                    const verifyRes = await API.post('verifyUserPassword', {
                        user_id: empId,
                        password
                    });
                    const u = verifyRes?.user;
                    if (!verifyRes?.success || !u?.user_id) {
                        Swal.showValidationMessage(verifyRes?.error || '驗證失敗');
                        return false;
                    }
                    return {
                        empId: String(u.user_id).trim(),
                        name: String(u.name || u.user_id).trim()
                    };
                } catch (err) {
                    Swal.showValidationMessage(err?.message || '員工編號或密碼驗證失敗');
                    return false;
                }
            }
        });

        return res.isConfirmed && res.value ? res.value : null;
    }

    window.replaceRowHandoverFromWithLogin = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || String(rec.check_status || '').trim() !== '待核對') return;

        const loginUser = getCurrentLoginUser();
        if (!loginUser) {
            await Swal.fire('無法取得登入者', '目前尚未取得登入者資訊', 'warning');
            return;
        }

        const ask = await Swal.fire({
            title: '確認改為登入者',
            text: `確定將此筆交接單的「交班人」取代為目前登入者：${loginUser.name} (${loginUser.empId})？`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: '確認取代',
            cancelButtonText: '取消'
        });
        if (!ask.isConfirmed) return;

        const curTo = (rec.receiver_emp_id || rec.receiver_name)
            ? { empId: String(rec.receiver_emp_id || '').trim(), name: String(rec.receiver_name || '').trim() }
            : resolveDefaultHandoverToUser();

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        try {
            await persistHandoverStaffChange(rec, loginUser, curTo);
            await Swal.fire({ icon: 'success', title: `交班人已改為 ${loginUser.name}`, timer: 1000, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新交班人', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    };

    window.replaceRowHandoverFromWithOther = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || String(rec.check_status || '').trim() !== '待核對') return;

        const picked = await promptVerifyUserByPassword('更換交班人', '交班人身分驗證');
        if (!picked) return;

        const curTo = (rec.receiver_emp_id || rec.receiver_name)
            ? { empId: String(rec.receiver_emp_id || '').trim(), name: String(rec.receiver_name || '').trim() }
            : resolveDefaultHandoverToUser();

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        try {
            await persistHandoverStaffChange(rec, picked, curTo);
            await Swal.fire({ icon: 'success', title: `交班人已取代為 ${picked.name}`, timer: 1000, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新交班人', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    };

    window.replaceRowHandoverToWithOther = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || String(rec.check_status || '').trim() !== '待核對') return;

        const picked = await promptVerifyUserByPassword('更換接班人', '接班人身分驗證');
        if (!picked) return;

        const station = String(rec.station || getCurrentStationName() || '').trim();
        const curFrom = (rec.handover_emp_id || rec.handover_name)
            ? { empId: String(rec.handover_emp_id || '').trim(), name: String(rec.handover_name || '').trim() }
            : resolveDefaultHandoverFromUser(station, rec.id);

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        try {
            await persistHandoverStaffChange(rec, curFrom, picked);
            await Swal.fire({ icon: 'success', title: `接班人已取代為 ${picked.name}`, timer: 1000, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新接班人', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    };

    function evaluateHandoverCycleState() {
        const station = getCurrentStationName();
        const isIpd = station === '住院藥局';
        const allowedShifts = getAllowedShiftsForStation(station);
        const todayPrefix = nowTaipeiStr().substring(0, 10);
        const validList = getSortedValidHandovers();
        const latestValid = validList[0] || null;

        const latestShift = latestValid ? normalizeShiftLabel(latestValid.shift_type) : '';
        const latestDone = Boolean(latestValid && latestValid.check_status === '已完成');
        const latestPending = Boolean(latestValid && latestValid.check_status === '待核對');
        const latestDate = latestValid ? toTaipeiTimeStr(latestValid.locked_end || latestValid.created_at || '').substring(0, 10) : '';

        const todayShiftSet = new Set(
            getTodayValidHandovers()
                .map(r => normalizeShiftLabel(r.shift_type))
                .filter(sh => allowedShifts.includes(sh))
        );

        const isKeyStation = station === '門診藥局' || station === '住院藥局';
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
            statusHint = '尚無有效交接紀錄，預設班別為「開門班」（每日各班別最多 1 次）。';
            stepperHtml = isIpd
                ? `<span class="text-danger">● 待執行開門班</span> ➔ 關門班 ➔ 鑰匙交接 ➔ 隔日開門班`
                : (isKeyStation
                    ? `<span class="text-danger">● 待執行開門班</span> ➔ 交接班（選填） ➔ 關門班 ➔ 鑰匙交接 ➔ 隔日開門班`
                    : `<span class="text-danger">● 待執行開門班</span> ➔ 交接班（選填） ➔ 關門班 ➔ 隔日開門班`);
        } else if (latestPending) {
            recommendedShift = allowedShifts.includes(latestShift) ? latestShift : '開門班';
            canCreate = false;
            blockReason = `⚠️ 目前最新一筆（${latestValid.id}｜${recommendedShift}）為「待核對」狀態，可於清單「更新」統計結束時間，或按「接班」完成封存／「作廢」。`;
            statusHint = blockReason;
            stepperHtml = `開門班 ➔ <span class="text-warning text-dark">● ${API.escapeHtml(recommendedShift)}（待核對中${isDispenseReturnOpen ? '；1-3級管藥調劑／退藥開放中' : ''}）</span> ➔ 關門班 ➔ 鑰匙交接`;
        } else if (latestShift === '開門班' && latestDone) {
            recommendedShift = isIpd ? '關門班' : (!todayShiftSet.has('交接班') ? '交接班' : '關門班');
            statusHint = isIpd
                ? '最新有效紀錄為「開門班（已完成）」，下一步可執行「關門班」；1-3級管藥調劑／退藥開放中。'
                : '最新有效紀錄為「開門班（已完成）」，可執行「交接班（選填）」或「關門班」；1-3級管藥調劑／退藥開放中。';
            stepperHtml = isIpd
                ? `開門班 (已完成) ➔ <span class="text-primary">● 可執行關門班（1-3級管藥調劑／退藥開放中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`
                : `開門班 (已完成) ➔ <span class="text-primary">● 可執行交接班（選填）／關門班（1-3級管藥調劑／退藥開放中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
        } else if (latestShift === '交接班' && latestDone) {
            recommendedShift = '關門班';
            statusHint = '最新有效紀錄為「交接班（已完成）」，下一步可執行「關門班」；1-3級管藥調劑／退藥開放中。';
            stepperHtml = `開門班 ➔ 交接班 (已完成) ➔ <span class="text-primary">● 可執行關門班（1-3級管藥調劑／退藥開放中）</span> ➔ 鑰匙交接 ➔ 隔日開門班`;
        } else if (latestShift === '關門班' && latestDone) {
            recommendedShift = '開門班';
            if (latestDate === todayPrefix) {
                canCreate = false;
                blockReason = `今日（${todayPrefix}）已完成「關門班」交接；若需重新調整請先將該筆關門班作廢，否則請於明日再執行開門班。`;
                statusHint = blockReason;
                stepperHtml = isKeyStation && isKeyLocked
                    ? `開門班 ➔ 關門班 ➔ 鑰匙交接 (已完成／鎖定中) ➔ <span class="text-primary">● 待隔日開門班解鎖</span>`
                    : `開門班 ➔ 關門班 (已完成) ➔ <span class="text-primary">● 待隔日執行開門班</span>`;
            } else {
                canCreate = true;
                statusHint = `前次（${latestDate}）已完成「關門班」，目前可新增「開門班」展開新循環。`;
                stepperHtml = `開門班 ➔ 關門班 (已完成) ➔ <span class="text-primary">● 可執行開門班（新循環）</span>`;
            }
        }

        if (canCreate && todayShiftSet.has(recommendedShift)) {
            const candidateOrder = isIpd
                ? ['關門班', '開門班']
                : (latestShift === '開門班' ? ['交接班', '關門班', '開門班'] : ['關門班', '交接班', '開門班']);
            const nextAvail = candidateOrder.find(s => !todayShiftSet.has(s));
            if (nextAvail) {
                recommendedShift = nextAvail;
            } else {
                canCreate = false;
                blockReason = `今日（${todayPrefix}）各班別已達每日上限。`;
                statusHint = blockReason;
            }
        }

        return {
            station,
            todayPrefix,
            latestValid,
            latestShift,
            latestDone,
            todayShiftSet,
            isDispenseReturnOpen,
            recommendedShift,
            canCreate,
            blockReason,
            statusHint,
            stepperHtml
        };
    }

    window.canUseCtrlDispenseOrReturn = function () {
        return evaluateHandoverCycleState().isDispenseReturnOpen;
    };

    function updateHandoverLockAndOptions() {
        const state = evaluateHandoverCycleState();
        const isOpenWindow = state.isDispenseReturnOpen;
        window.isCtrlDispenseReturnUnlocked = isOpenWindow;
        window.ctrlSystemStatus = isOpenWindow
            ? 'OPEN'
            : (state.latestShift === '關門班' && state.latestDone ? 'LOCKED_POST' : 'LOCKED_PRE');
        window.syncCtrlWorkLockUI?.();
    }

    function hasCompletedOpenShiftInCurrentCycle(validList = null) {
        const list = Array.isArray(validList) ? validList : getSortedValidHandovers();
        if (!list.length) return false;
        const latestCompleted = list.find(r => String(r?.check_status || '').trim() === '已完成');
        if (!latestCompleted) return false;
        if (normalizeShiftLabel(latestCompleted.shift_type) === '關門班') {
            return false;
        }
        return list.some(r =>
            String(r?.check_status || '').trim() === '已完成' &&
            normalizeShiftLabel(r?.shift_type) === '開門班'
        );
    }

    function updateHandoverListDefaultShift() {
        window.syncHandoverShiftOptionsForStation?.();
        const select = document.getElementById('handoverListShiftSelect');
        const hint = document.getElementById('handoverNextShiftHint');
        const flowEl = document.getElementById('handoverFlowStepper');
        const createBtn = document.getElementById('createHandoverFromListBtn');
        const state = evaluateHandoverCycleState();
        const validList = getSortedValidHandovers();
        const hasOpenDone = hasCompletedOpenShiftInCurrentCycle(validList);

        if (flowEl) {
            flowEl.innerHTML = `循環進度：${state.stepperHtml}`;
        }

        let effectiveRecommendedShift = state.recommendedShift;
        if (select) {
            if (!hasOpenDone) {
                effectiveRecommendedShift = '開門班';
                Array.from(select.options).forEach(opt => {
                    const isOpen = normalizeShiftLabel(opt.value) === '開門班';
                    opt.disabled = !isOpen || state.todayShiftSet.has('開門班');
                });
                select.value = '開門班';
            } else {
                Array.from(select.options).forEach(opt => {
                    opt.disabled = state.todayShiftSet.has(normalizeShiftLabel(opt.value));
                });
                select.value = state.recommendedShift;
            }
        }

        const chosenShift = normalizeShiftLabel(select?.value || effectiveRecommendedShift || '開門班');
        const shouldDisable =
            isHandoverActionBusy ||
            !state.canCreate ||
            (!hasOpenDone && chosenShift !== '開門班') ||
            Boolean(state.todayShiftSet.has(chosenShift));

        if (createBtn) {
            createBtn.textContent = '新增交接班';
            createBtn.disabled = shouldDisable;
            createBtn.classList.toggle('disabled', shouldDisable);
        }

        if (hint) {
            if (!state.canCreate && state.blockReason) {
                hint.innerHTML = `<span class="text-danger fw-bold">${API.escapeHtml(state.blockReason)}</span>`;
            } else if (!hasOpenDone) {
                hint.innerText = `尚未完成本輪「開門班」，目前交接別僅可選擇「開門班」（今日已建立班別：${state.todayShiftSet.size ? Array.from(state.todayShiftSet).join('、') : '無'}）`;
            } else {
                hint.innerText = `${state.statusHint}（今日已建立班別：${state.todayShiftSet.size ? Array.from(state.todayShiftSet).join('、') : '無'}）`;
            }
        }
    }

    function calcUnitSignedTransferQty(tx, stationName) {
        const absQty = Math.abs(Number(tx.quantity || 0));
        const outDept = String(tx.out_dept || '').trim();
        const inDept = String(tx.in_dept || '').trim();
        if (!stationName) return absQty;
        if (inDept === stationName && outDept !== stationName) return absQty;
        if (outDept === stationName && inDept !== stationName) return -absQty;
        return 0;
    }

    function normalizeCalendarDateStr(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        const mDash = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (mDash) return `${mDash[1]}-${mDash[2].padStart(2, '0')}-${mDash[3].padStart(2, '0')}`;
        const mCompact = s.match(/^(\d{4})(\d{2})(\d{2})/);
        if (mCompact) return `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
        return '';
    }

    function isValidCalendarYMD(yStr, mStr, dStr) {
        const y = Number(yStr);
        const m = Number(mStr);
        const d = Number(dStr);
        if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
    }

    function extractHandoverPrescriptionDate(t) {
        const direct = normalizeCalendarDateStr(t?.prescribe_date);
        if (direct) return direct;
        const rawBc = String(t?.raw_barcode || '').trim();
        if (!rawBc) return '';
        const segs = rawBc.split(';').map(x => x.trim());
        for (const seg of segs.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarYMD(mTs[1], mTs[2], mTs[3])) return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
        }
        for (const seg of segs.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarYMD(mDate[1], mDate[2], mDate[3])) return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
        }
        return '';
    }

    function isHandoverNonSameDayOpdReturn(t, station) {
        if (station !== '門診藥局') return false;
        const isReturn = String(t?.action_type || '').includes('退藥') || Number(t?.quantity) > 0;
        if (!isReturn) return false;
        const prescDate = extractHandoverPrescriptionDate(t);
        if (!prescDate) return false;
        const execDate = toTaipeiTimeStr(t?.taipeiTime || t?.created_at).substring(0, 10) || nowTaipeiStr().substring(0, 10);
        return prescDate !== execDate;
    }

    function computeDrugPeriodBreakdown(txList, station) {
        let totalChange = 0;
        let transferQty = 0;
        let usageExclTransferQty = 0;
        let nonSameDayReturnQty = 0;

        (txList || []).forEach(t => {
            const delta = Number(t.delta ?? 0);
            totalChange += delta;
            if (String(t.record_category || '').trim() === '調撥') {
                transferQty += delta;
            } else if (isHandoverNonSameDayOpdReturn(t, station)) {
                nonSameDayReturnQty += delta;
            } else {
                usageExclTransferQty += delta;
            }
        });

        return { totalChange, transferQty, usageExclTransferQty, nonSameDayReturnQty };
    }

    window.computeHandoverShiftCalcRows = async function (record, { syncActualWithBalance = false } = {}) {
        const station = String(record?.station || getCurrentStationName() || '').trim();
        if (!station || !record) {
            currentHandoverCalcRows = [];
            return [];
        }

        if (syncActualWithBalance) {
            actualQtyDraftMap = {};
        }

        const latestValid = getLatestValidHandover();
        const isLatestValid = Boolean(latestValid && String(latestValid.id) === String(record.id));
        const isPendingRec = String(record.check_status || '').trim() === '待核對';
        const isEditableLatest = Boolean(isLatestValid && isPendingRec);

        const nowTp = nowTaipeiStr();
        const todayPrefix = nowTp.substring(0, 10);
        const lastCompleted = getLastCompletedHandover();
        const defaultStart = lastCompleted ? getRecordEffectiveTime(lastCompleted) : `${todayPrefix} 00:00:00`;

        const periodStart = toTaipeiTimeStr(record.period_start || record.created_at || defaultStart);
        const lockedEnd = toTaipeiTimeStr(record.locked_end || record.created_at || nowTp);

        currentPeriodStartStr = periodStart;
        currentLockedEndStr = lockedEnd;

        const queryStartDate = periodStart.substring(0, 10) || todayPrefix;
        const queryEndDate = (nowTp.substring(0, 10) > lockedEnd.substring(0, 10))
            ? nowTp.substring(0, 10)
            : (lockedEnd.substring(0, 10) || todayPrefix);

        let allTx = [];
        try {
            const rows = await API.get('getTransactions', {
                startDate: queryStartDate,
                endDate: queryEndDate,
                category: '全部',
                isCtrl: '1'
            });
            allTx = Array.isArray(rows) ? rows : [];
        } catch (_) {
            allTx = [];
        }

        let rtBalMap = null;
        try {
            const balRes = await API.get('getCtrlRealtimeBalances', { station });
            if (balRes && balRes.balances && typeof balRes.balances === 'object') {
                rtBalMap = balRes.balances;
            }
        } catch (_) {
            rtBalMap = null;
        }

        const calcTxDelta = (t) => {
            if (t.record_category === '調劑') return Number(t.quantity || 0);
            if (t.record_category === '調撥') return calcUnitSignedTransferQty(t, station);
            return 0;
        };

        const stationNormalTx = allTx
            .filter(r => {
                if (r.record_status === '已作廢') return false;
                const ts = toTaipeiTimeStr(r.created_at);
                if (!ts) return false;
                if (r.record_category === '調劑') return String(r.station || '').trim() === station;
                if (r.record_category === '調撥') {
                    return String(r.out_dept || '').trim() === station || String(r.in_dept || '').trim() === station;
                }
                return false;
            })
            .sort((a, b) => toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at)));

        const prevCompletedHandover = isPendingRec
            ? ((Array.isArray(window.handoverList) ? window.handoverList : [])
                .filter(h => {
                    if (!h || String(h.check_status || '').trim() !== '已完成') return false;
                    if (station && h.station && String(h.station).trim() !== station) return false;
                    if (record.id && String(h.id) === String(record.id)) return false;
                    const hEnd = toTaipeiTimeStr(h.locked_end || h.created_at || '');
                    return !lockedEnd || hEnd <= lockedEnd;
                })
                .sort((a, b) => {
                    const ta = toTaipeiTimeStr(a.locked_end || a.created_at || '');
                    const tb = toTaipeiTimeStr(b.locked_end || b.created_at || '');
                    if (tb !== ta) return tb.localeCompare(ta);
                    return String(b.id || '').localeCompare(String(a.id || ''));
                })[0] || null)
            : null;

        const prevSnapMap = new Map();
        if (prevCompletedHandover && Array.isArray(prevCompletedHandover.snapshot)) {
            prevCompletedHandover.snapshot.forEach(s => {
                const k = String(s?.inv_code || '').trim().toUpperCase();
                if (!k) return;
                const rawVal = s.actual_qty ?? s.theoretical_qty ?? s.current_balance ?? s.prev_balance;
                if (rawVal !== null && rawVal !== undefined && rawVal !== '' && !isNaN(Number(rawVal))) {
                    prevSnapMap.set(k, Number(rawVal));
                }
            });
        }

        const curRecSnapMap = new Map();
        if (Array.isArray(record.snapshot)) {
            record.snapshot.forEach(s => {
                const k = String(s?.inv_code || '').trim().toUpperCase();
                if (!k) return;
                curRecSnapMap.set(k, s);
            });
        }

        const masterPriceMap = new Map();
        [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : []),
            ...(Array.isArray(window.realDrugDB) ? window.realDrugDB : [])
        ].forEach(d => {
            const k = String(d?.inv_code || '').trim().toUpperCase();
            const pc = String(d?.price_code || '').trim().toUpperCase();
            if (k && pc && !masterPriceMap.has(k)) masterPriceMap.set(k, pc);
        });

        const drugs = [...(window.ctrlDrugDB || [])].sort((a, b) =>
            String(a?.inv_code || '').trim().toUpperCase().localeCompare(
                String(b?.inv_code || '').trim().toUpperCase(),
                undefined,
                { numeric: true, sensitivity: 'base' }
            )
        );

        currentHandoverCalcRows = drugs.map(d => {
            const inv = String(d.inv_code || '').trim().toUpperCase();
            const upperPc = String(d.price_code || masterPriceMap.get(inv) || '').trim().toUpperCase();

            const drugPeriodTx = [];
            let postLockedDeltaSum = 0;

            stationNormalTx
                .filter(t => String(t.inv_code || '').trim().toUpperCase() === inv)
                .forEach(t => {
                    const ts = toTaipeiTimeStr(t.created_at);
                    const delta = calcTxDelta(t);
                    if (ts > periodStart && ts <= lockedEnd) {
                        drugPeriodTx.push({
                            ...t,
                            taipeiTime: ts,
                            delta
                        });
                    } else if (ts > lockedEnd) {
                        postLockedDeltaSum += delta;
                    }
                });

            const breakdown = computeDrugPeriodBreakdown(drugPeriodTx, station);
            const periodNet = Number(breakdown.totalChange ?? 0);

            let rtBal = null;
            if (rtBalMap) {
                if (Object.prototype.hasOwnProperty.call(rtBalMap, inv)) {
                    rtBal = Number(rtBalMap[inv] ?? 0);
                } else {
                    const matchedKey = Object.keys(rtBalMap).find(k => k.toUpperCase() === inv);
                    if (matchedKey) rtBal = Number(rtBalMap[matchedKey] ?? 0);
                }
            }

            const endPointBalance = prevSnapMap.has(inv)
                ? (prevSnapMap.get(inv) + periodNet)
                : ((rtBal !== null && !isNaN(rtBal)) ? (rtBal - postLockedDeltaSum) : periodNet);

            const startPointBalance = prevSnapMap.has(inv)
                ? prevSnapMap.get(inv)
                : (endPointBalance - periodNet);

            const hasPrevReference = isPendingRec && prevSnapMap.has(inv);
            const prevRefVal = hasPrevReference ? prevSnapMap.get(inv) : null;
            const prevBalanceMismatch = hasPrevReference && Number(startPointBalance) !== Number(prevRefVal);

            const savedSnapItem = curRecSnapMap.get(inv);
            const savedActual = savedSnapItem && savedSnapItem.actual_qty !== undefined && savedSnapItem.actual_qty !== null && savedSnapItem.actual_qty !== ''
                ? Number(savedSnapItem.actual_qty)
                : null;
            const savedAbnReason = savedSnapItem ? String(savedSnapItem.abnormal_reason || '').trim() : '';
            if (savedAbnReason && !abnormalHandoverReasonMap[inv]) {
                abnormalHandoverReasonMap[inv] = savedAbnReason;
            }

            const actualQty = syncActualWithBalance
                ? endPointBalance
                : (actualQtyDraftMap[inv] !== undefined
                    ? Number(actualQtyDraftMap[inv])
                    : (savedActual !== null && !isNaN(savedActual) ? savedActual : endPointBalance));

            if (isEditableLatest && actualQtyDraftMap[inv] === undefined && savedActual !== null && !isNaN(savedActual)) {
                actualQtyDraftMap[inv] = savedActual;
            }

            return {
                inv_code: d.inv_code,
                price_code: upperPc,
                drug_name: d.drug_name || '',
                prev_balance: startPointBalance,
                prev_balance_mismatch: prevBalanceMismatch,
                dispense_qty: breakdown.usageExclTransferQty,
                transfer_qty: breakdown.transferQty,
                non_same_day_return_qty: breakdown.nonSameDayReturnQty,
                period_net_change: periodNet,
                current_balance: endPointBalance,
                actual_qty: actualQty,
                abnormal_reason: abnormalHandoverReasonMap[inv] || savedAbnReason || '',
                editable: isEditableLatest,
                txList: drugPeriodTx
            };
        });

        return currentHandoverCalcRows;
    };

    function buildSnapshotPayload(reasonByInv = {}) {
        return (currentHandoverCalcRows || []).map(r => {
            const k = String(r.inv_code || '').trim().toUpperCase();
            const theo = Number(r.current_balance ?? 0);
            const act = Number(r.actual_qty ?? theo);
            const reason = act !== theo
                ? String(reasonByInv[k] || abnormalHandoverReasonMap[k] || r.abnormal_reason || '').trim()
                : '';
            return {
                inv_code: r.inv_code,
                price_code: String(r.price_code || '').trim().toUpperCase(),
                drug_name: r.drug_name,
                prev_balance: r.prev_balance,
                period_net_change: r.period_net_change,
                transfer_qty: r.transfer_qty,
                dispense_qty: r.dispense_qty,
                non_same_day_return_qty: r.non_same_day_return_qty,
                theoretical_qty: theo,
                actual_qty: act,
                abnormal_reason: reason
            };
        });
    }

    window.persistHandoverActualQtyDraft = async function (invCode, val, opts = {}) {
        const key = String(invCode || '').trim().toUpperCase();
        const row = currentHandoverCalcRows.find(r => String(r.inv_code || '').trim().toUpperCase() === key);
        const theo = Number(row?.current_balance ?? 0);
        const parsed = parseInt(val, 10);
        const cleanNum = isNaN(parsed) ? theo : parsed;

        actualQtyDraftMap[key] = cleanNum;
        if (row) row.actual_qty = cleanNum;

        const targetRec = opts.record || getPendingHandover() || getLatestValidHandover();
        if (!targetRec || String(targetRec.check_status || '').trim() !== '待核對') {
            return cleanNum;
        }

        const fromEmpId = String(targetRec.handover_emp_id || getCurrentLoginUser()?.empId || '').trim();
        if (!fromEmpId) return cleanNum;

        try {
            await API.post('upsertPendingHandover', {
                id: targetRec.id,
                station: targetRec.station || getCurrentStationName(),
                shift_type: normalizeShiftLabel(targetRec.shift_type),
                handover_emp_id: fromEmpId,
                receiver_emp_id: String(targetRec.receiver_emp_id || '').trim(),
                remark: targetRec.remark || '',
                abnormal_handover_reason: extractAbnormalHandoverReason(targetRec),
                period_start: toTaipeiTimeStr(targetRec.period_start || targetRec.created_at),
                locked_end: toTaipeiTimeStr(targetRec.locked_end || targetRec.created_at),
                snapshot: buildSnapshotPayload()
            });
            if (Array.isArray(window.handoverList)) {
                const hit = window.handoverList.find(h => String(h.id) === String(targetRec.id));
                if (hit) {
                    hit.snapshot = buildSnapshotPayload();
                }
            }
        } catch (err) {
            console.warn('儲存實體點交數量快照失敗:', err);
        }

        return cleanNum;
    };

    window.setHandoverActualQtyDraft = function (invCode, val) {
        const key = String(invCode || '').trim().toUpperCase();
        const num = parseInt(val, 10);
        const cleanNum = isNaN(num) ? 0 : num;
        actualQtyDraftMap[key] = cleanNum;
        const row = currentHandoverCalcRows.find(r => String(r.inv_code || '').trim().toUpperCase() === key);
        if (row) row.actual_qty = cleanNum;
        return cleanNum;
    };

    window.getHandoverBalanceDiffs = function () {
        return (currentHandoverCalcRows || [])
            .map(row => {
                const theo = Number(row.current_balance ?? 0);
                const act = Number(row.actual_qty ?? theo);
                return act !== theo ? { row, theo, act, diff: act - theo } : null;
            })
            .filter(Boolean);
    };

    async function saveUpdatedLockedEnd(rec, nextEndTime) {
        const fixedStart = toTaipeiTimeStr(rec.period_start || rec.created_at);
        const cleanEnd = toTaipeiTimeStr(nextEndTime);
        if (!cleanEnd || (fixedStart && cleanEnd < fixedStart)) {
            await Swal.fire('時間無效', '統計迄時間不可早於統計起時間', 'warning');
            return false;
        }

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        Swal.fire({
            title: '重算結存與快照中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            const updatedRec = {
                ...rec,
                period_start: fixedStart,
                locked_end: cleanEnd
            };
            await window.computeHandoverShiftCalcRows(updatedRec, { syncActualWithBalance: true });
            const snapshot = buildSnapshotPayload();

            await API.post('upsertPendingHandover', {
                id: rec.id,
                station: rec.station || getCurrentStationName(),
                shift_type: normalizeShiftLabel(rec.shift_type),
                handover_emp_id: rec.handover_emp_id || window.currentUser?.empId || '',
                receiver_emp_id: rec.receiver_emp_id || '',
                remark: rec.remark || '',
                abnormal_handover_reason: '',
                period_start: fixedStart,
                locked_end: cleanEnd,
                snapshot
            });

            await window.fetchHandoverHistoryFromDB();
            await Swal.fire({
                icon: 'success',
                title: '已更新統計迄時間與快照',
                html: `最新統計迄時間：<strong>${API.escapeHtml(cleanEnd)}</strong>`,
                timer: 1400,
                showConfirmButton: false
            });
            return true;
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新統計迄時間', 'error');
            return false;
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    }

    async function createHandoverFromList() {
        if (isHandoverActionBusy) return;
        const station = getCurrentStationName();
        const shiftType = normalizeShiftLabel(document.getElementById('handoverListShiftSelect')?.value || '開門班');
        const loginUser = getCurrentLoginUser();

        const pending = getPendingHandover();
        if (pending) {
            await Swal.fire(
                '尚有待核對交接單',
                `目前已有「待核對」交接單（${pending.id}），請先於清單「更新」時間或按「接班」完成封存／「作廢」。`,
                'warning'
            );
            return;
        }

        const dupToday = getTodayValidHandovers().find(r => normalizeShiftLabel(r.shift_type) === shiftType);
        if (dupToday) {
            await Swal.fire(
                '今日已建立過此班別',
                `今日（${nowTaipeiStr().substring(0, 10)}）已有「${shiftType}」的有效交接紀錄（${dupToday.id}），每日各班別最多僅能建立一次。`,
                'warning'
            );
            return;
        }

        const defaultHo = resolveDefaultHandoverFromUser(station);
        const defaultTo = resolveDefaultHandoverToUser();
        const effectiveHandoverEmpId = String(defaultHo?.empId || loginUser?.empId || '').trim();
        const effectiveHandoverName = String(defaultHo?.name || loginUser?.name || effectiveHandoverEmpId).trim();
        const effectiveReceiverEmpId = String(defaultTo?.empId || '').trim();

        if (!effectiveHandoverEmpId) {
            await Swal.fire('缺少交班人員', '找不到預設交班人員編或目前登入人員編', 'warning');
            return;
        }

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        Swal.fire({
            title: '建立交接班中...',
            text: '正在鎖定統計起迄時間與結存，請稍候',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            const createdAtNow = nowTaipeiStr();
            const todayPrefix = createdAtNow.substring(0, 10);
            const lastCompleted = getLastCompletedHandover();
            const periodStart = lastCompleted ? getRecordEffectiveTime(lastCompleted) : `${todayPrefix} 00:00:00`;
            const lockedEnd = createdAtNow;

            actualQtyDraftMap = {};
            abnormalHandoverReasonMap = {};
            const tempRec = {
                id: `HO_${Date.now()}`,
                station,
                shift_type: shiftType,
                check_status: '待核對',
                period_start: periodStart,
                locked_end: lockedEnd,
                created_at: createdAtNow
            };
            await window.computeHandoverShiftCalcRows(tempRec, { syncActualWithBalance: true });
            const snapshot = buildSnapshotPayload();

            await API.post('createHandover', {
                station,
                shift_type: shiftType,
                handover_emp_id: effectiveHandoverEmpId,
                handover_name: effectiveHandoverName,
                receiver_emp_id: effectiveReceiverEmpId,
                receiver_password: '',
                remark: '',
                period_start: periodStart,
                locked_end: lockedEnd,
                skip_password_check: true,
                snapshot
            });

            await window.fetchHandoverHistoryFromDB();
            Swal.close();
        } catch (err) {
            await Swal.fire('新增交接班失敗', err.message || '建立失敗', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    }

    window.promptUpdateHandoverEndTime = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const latestValid = getLatestValidHandover();
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || !latestValid || String(latestValid.id) !== String(rec.id) || String(rec.check_status || '').trim() !== '待核對') {
            await Swal.fire('無法更新', '僅最新一筆「待核對」且尚未完成接班的交接紀錄可更新統計迄時間', 'warning');
            return;
        }

        const fixedStart = toTaipeiTimeStr(rec.period_start || rec.created_at);
        const nextEndTime = nowTaipeiStr();

        const ask = await Swal.fire({
            icon: 'question',
            title: '確認更新統計迄時間為現在？',
            html: `
                <div class="text-start small">
                    <div class="mb-1">交接單號：<span class="font-monospace fw-bold">${API.escapeHtml(rec.id)}</span>（${API.escapeHtml(normalizeShiftLabel(rec.shift_type))}）</div>
                    <div class="mb-1">統計起（固定）：<span class="font-monospace">${API.escapeHtml(fixedStart)}</span></div>
                    <div class="mb-1">原統計迄：<span class="font-monospace text-muted">${API.escapeHtml(toTaipeiTimeStr(rec.locked_end || rec.created_at))}</span></div>
                    <div>新統計迄：<span class="font-monospace fw-bold text-danger">${API.escapeHtml(nextEndTime)}</span></div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認更新',
            cancelButtonText: '取消',
            confirmButtonColor: '#dc3545'
        });
        if (!ask.isConfirmed) return;

        await saveUpdatedLockedEnd(rec, nextEndTime);
    };

    window.promptEditHandoverEndTime = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const latestValid = getLatestValidHandover();
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || !latestValid || String(latestValid.id) !== String(rec.id) || String(rec.check_status || '').trim() !== '待核對') {
            await Swal.fire('無法修改', '僅最新一筆「待核對」且尚未完成接班的交接紀錄可修改統計迄時間', 'warning');
            return;
        }

        const fixedStart = toTaipeiTimeStr(rec.period_start || rec.created_at);
        const curEnd = toTaipeiTimeStr(rec.locked_end || rec.created_at || nowTaipeiStr());

        const res = await Swal.fire({
            title: '修改統計迄時間',
            html: `
                <div class="text-start small">
                    <div class="mb-2">交接單號：<span class="font-monospace fw-bold">${API.escapeHtml(rec.id)}</span>（${API.escapeHtml(normalizeShiftLabel(rec.shift_type))}）</div>
                    <div class="mb-2">
                        <label class="form-label fw-bold mb-1">統計起時間（鎖定不可調整）</label>
                        <input type="text" class="form-control form-control-sm font-monospace bg-light" value="${API.escapeHtml(fixedStart)}" readonly>
                    </div>
                    <div class="mb-1">
                        <div class="d-flex justify-content-between align-items-center mb-1">
                            <label for="swalCustomLockedEndInput" class="form-label fw-bold text-danger mb-0">統計迄時間</label>
                            <button type="button" id="swalFillNowEndTimeBtn" class="btn btn-sm btn-outline-secondary py-0 px-2">帶入現在時間</button>
                        </div>
                        <input type="datetime-local" id="swalCustomLockedEndInput" class="form-control form-control-sm font-monospace" value="${API.escapeHtml(toDateTimeLocalValue(curEnd))}">
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '儲存並重算',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd',
            didOpen: () => {
                document.getElementById('swalFillNowEndTimeBtn')?.addEventListener('click', () => {
                    const inp = document.getElementById('swalCustomLockedEndInput');
                    if (inp) inp.value = toDateTimeLocalValue(nowTaipeiStr());
                });
            },
            preConfirm: () => {
                const rawVal = document.getElementById('swalCustomLockedEndInput')?.value || '';
                const formatted = fromDateTimeLocalValue(rawVal);
                if (!formatted) {
                    Swal.showValidationMessage('請輸入有效的統計迄時間');
                    return false;
                }
                if (fixedStart && formatted < fixedStart) {
                    Swal.showValidationMessage('統計迄時間不可早於統計起時間');
                    return false;
                }
                return formatted;
            }
        });

        if (!res.isConfirmed || !res.value) return;
        await saveUpdatedLockedEnd(rec, res.value);
    };

    async function collectPeriodAbnormalTxInfo(station, periodStart, lockedEnd) {
        const startDate = String(periodStart || '').substring(0, 10);
        const endDate = String(lockedEnd || '').substring(0, 10);
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '全部',
                isCtrl: '1'
            });
            const list = Array.isArray(rows) ? rows : [];
            const abnormalRows = list.filter(r => {
                if (!r || r.record_status === '已作廢') return false;
                if (String(r.review_status || '').trim() !== '異常') return false;
                const ts = toTaipeiTimeStr(r.created_at);
                if (!ts || (periodStart && ts < periodStart) || (lockedEnd && ts > lockedEnd)) return false;
                if (station) {
                    const matchSt = String(r.station || '').trim() === station ||
                        String(r.out_dept || '').trim() === station ||
                        String(r.in_dept || '').trim() === station;
                    if (!matchSt) return false;
                }
                return true;
            });
            const missingReasonRows = abnormalRows.filter(r => !String(r.review_reason || '').trim());
            return { abnormalRows, missingReasonRows };
        } catch (_) {
            return { abnormalRows: [], missingReasonRows: [] };
        }
    }

    window.promptCompleteHandoverReceiver = async function (handoverId) {
        if (isHandoverActionBusy) return;
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec || String(rec.check_status || '').trim() !== '待核對') {
            await Swal.fire('無法接班', '僅「待核對」狀態的交接單可執行接班確認', 'warning');
            return;
        }

        const station = String(rec.station || getCurrentStationName() || '').trim();
        const periodStart = toTaipeiTimeStr(rec.period_start || rec.created_at);
        const lockedEnd = toTaipeiTimeStr(rec.locked_end || rec.created_at || nowTaipeiStr());

        if (typeof window.checkHandoverUnreviewedBlock === 'function') {
            const blocked = await window.checkHandoverUnreviewedBlock({ start: periodStart, end: lockedEnd });
            if (blocked) return;
        }

        await window.computeHandoverShiftCalcRows(rec, { syncActualWithBalance: false });
        const diffs = window.getHandoverBalanceDiffs();
        const hasDiff = diffs.length > 0;
        const { abnormalRows, missingReasonRows } = await collectPeriodAbnormalTxInfo(station, periodStart, lockedEnd);
        const needAbnormalHandoverReason = hasDiff || missingReasonRows.length > 0;

        const defaultReceiver = (rec.receiver_emp_id || rec.receiver_name)
            ? { empId: String(rec.receiver_emp_id || '').trim(), name: String(rec.receiver_name || rec.receiver_emp_id || '').trim() }
            : resolveDefaultHandoverToUser();
        let selectedReceiver = defaultReceiver ? { ...defaultReceiver } : null;
        let activeIdx = -1;

        const existingAbnReason = extractAbnormalHandoverReason(rec) ||
            diffs.map(d => abnormalHandoverReasonMap[String(d.row.inv_code || '').trim().toUpperCase()] || d.row.abnormal_reason || '').find(Boolean) ||
            '';

        const diffSummaryHtml = hasDiff
            ? `<div class="alert alert-warning py-2 px-2 small mb-2">
                <strong>⚠️ 偵測到 ${diffs.length} 項實體點交與理論結存不符</strong>：
                <div class="mt-1">${diffs.slice(0, 6).map(d => `<div>• ${API.escapeHtml(d.row.inv_code)}：理論 ${d.theo} / 實體 ${d.act}（差 ${d.diff > 0 ? '+' + d.diff : d.diff}）</div>`).join('')}</div>
               </div>`
            : '';

        const abnormalTxHtml = abnormalRows.length
            ? `<div class="alert alert-info py-2 px-2 small mb-2">
                <strong>📌 區間內異常標記紀錄（${abnormalRows.length} 筆）</strong>：
                <div class="mt-1">${abnormalRows.slice(0, 5).map(r => {
                    const rsn = String(r.review_reason || '').trim();
                    return `<div>• ${API.escapeHtml(r.inv_code || '')} ${API.escapeHtml(r.drug_name || '')}：${rsn ? `<span class="text-success fw-bold">已填原因（${API.escapeHtml(rsn)}）</span>` : '<span class="text-danger fw-bold">尚未填寫原因</span>'}</div>`;
                }).join('')}</div>
               </div>`
            : '';

        const result = await Swal.fire({
            title: '接班確認與密碼驗證',
            width: 580,
            html: `
                <div class="text-start small">
                    <div class="mb-2">交接單號：<span class="font-monospace fw-bold">${API.escapeHtml(rec.id)}</span>（${API.escapeHtml(normalizeShiftLabel(rec.shift_type))}｜交班人：${API.escapeHtml(rec.handover_name || rec.handover_emp_id || '-')}）</div>
                    ${diffSummaryHtml}
                    ${abnormalTxHtml}
                    <label class="form-label fw-bold mb-1">接班藥師（可輸入員編或姓名，↑↓ 選取）：</label>
                    <div class="position-relative mb-2">
                        <input type="text" id="swalHoRecOpInput" class="form-control form-control-sm" autocomplete="off"
                            value="${defaultReceiver ? API.escapeHtml(`${defaultReceiver.name} (${defaultReceiver.empId})`) : ''}"
                            placeholder="輸入員編或姓名...">
                        <div id="swalHoRecOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index:2050;max-height:160px;overflow-y:auto;display:none;"></div>
                    </div>
                    <div id="swalHoRecOpSelected" class="text-primary fw-bold mb-2">
                        ${defaultReceiver ? `已選：${API.escapeHtml(defaultReceiver.name)} (${API.escapeHtml(defaultReceiver.empId)})` : '尚未選擇接班藥師'}
                    </div>
                    <label for="swalHoRecPwdInput" class="form-label fw-bold mb-1">接班藥師密碼：</label>
                    <input type="password" id="swalHoRecPwdInput" class="form-control form-control-sm mb-2" placeholder="請輸入接班藥師登入密碼" autocomplete="off">
                    ${needAbnormalHandoverReason ? `
                        <label for="swalHoAbnormalReasonInput" class="form-label fw-bold text-danger mb-1">異常交班理由（必填）：</label>
                        <input type="text" id="swalHoAbnormalReasonInput" class="form-control form-control-sm mb-2" value="${API.escapeHtml(existingAbnReason)}" placeholder="請輸入異常交班理由...">
                    ` : ''}
                    <label for="swalHoRecRemarkInput" class="form-label fw-bold mb-1">
                        備註${hasDiff ? '（差異原因必填）' : '（交／接班為同一人時必填）'}：
                    </label>
                    <textarea id="swalHoRecRemarkInput" class="form-control form-control-sm" rows="2" placeholder="請輸入備註說明...">${API.escapeHtml(rec.remark || '')}</textarea>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認接班並封存',
            cancelButtonText: '取消',
            confirmButtonColor: '#198754',
            didOpen: () => {
                const opInput = document.getElementById('swalHoRecOpInput');
                const dropEl = document.getElementById('swalHoRecOpDropdown');
                const selEl = document.getElementById('swalHoRecOpSelected');
                let matches = [];

                const chooseUser = (u) => {
                    if (!u) return;
                    selectedReceiver = { empId: u.user_id, name: u.name };
                    opInput.value = `${u.name} (${u.user_id})`;
                    if (selEl) selEl.textContent = `已選：${u.name} (${u.user_id})`;
                    dropEl.style.display = 'none';
                    activeIdx = -1;
                    document.getElementById('swalHoRecPwdInput')?.focus();
                };

                const renderMatches = (q) => {
                    const kw = String(q || '').trim().toUpperCase();
                    dropEl.innerHTML = '';
                    activeIdx = -1;
                    if (!kw) {
                        dropEl.style.display = 'none';
                        return;
                    }
                    matches = (window.realUserDB || []).filter(u =>
                        String(u.user_id || '').toUpperCase().includes(kw) ||
                        String(u.name || '').toUpperCase().includes(kw)
                    ).slice(0, 12);

                    if (!matches.length) {
                        dropEl.innerHTML = '<div class="list-group-item small text-muted py-1">查無符合人員</div>';
                        dropEl.style.display = 'block';
                        return;
                    }

                    dropEl.innerHTML = matches.map((u, idx) => `
                        <button type="button" class="list-group-item list-group-item-action small py-1 ${idx === 0 ? 'active' : ''}" data-idx="${idx}">
                            ${API.escapeHtml(u.name)} (${API.escapeHtml(u.user_id)})
                        </button>
                    `).join('');
                    activeIdx = 0;
                    dropEl.style.display = 'block';

                    dropEl.querySelectorAll('[data-idx]').forEach(btn => {
                        btn.addEventListener('click', () => chooseUser(matches[parseInt(btn.getAttribute('data-idx'), 10)]));
                    });
                };

                opInput?.addEventListener('input', (e) => {
                    selectedReceiver = null;
                    if (selEl) selEl.textContent = '請從下拉清單選擇接班藥師';
                    renderMatches(e.target.value);
                });

                opInput?.addEventListener('keydown', (e) => {
                    const btns = Array.from(dropEl.querySelectorAll('button[data-idx]'));
                    if (!btns.length) return;
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        activeIdx = (activeIdx + 1) % btns.length;
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        activeIdx = (activeIdx - 1 + btns.length) % btns.length;
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        chooseUser(matches[activeIdx >= 0 ? activeIdx : 0]);
                        return;
                    }
                    btns.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
                });
            },
            preConfirm: () => {
                const rawOp = String(document.getElementById('swalHoRecOpInput')?.value || '').trim();
                if (!selectedReceiver?.empId && rawOp) {
                    const m = rawOp.match(/\(([^)]+)\)$/);
                    const cand = (m ? m[1] : rawOp).trim().toUpperCase();
                    const found = (window.realUserDB || []).find(u =>
                        String(u.user_id || '').trim().toUpperCase() === cand ||
                        String(u.name || '').trim().toUpperCase() === rawOp.toUpperCase()
                    );
                    if (found) selectedReceiver = { empId: found.user_id, name: found.name };
                }

                const pwd = String(document.getElementById('swalHoRecPwdInput')?.value || '').trim();
                const abnReason = String(document.getElementById('swalHoAbnormalReasonInput')?.value ?? existingAbnReason).trim();
                const remark = String(document.getElementById('swalHoRecRemarkInput')?.value || '').trim();
                const handoverEmpId = String(rec.handover_emp_id || '').trim();

                if (!selectedReceiver?.empId) {
                    Swal.showValidationMessage('請先選擇接班藥師');
                    return false;
                }
                if (!pwd) {
                    Swal.showValidationMessage('請輸入接班藥師密碼');
                    return false;
                }
                if (handoverEmpId && handoverEmpId.toUpperCase() === selectedReceiver.empId.toUpperCase() && !remark) {
                    Swal.showValidationMessage('交班藥師與接班藥師為同一人時，必須填寫備註');
                    return false;
                }
                if (needAbnormalHandoverReason && !abnReason) {
                    Swal.showValidationMessage('有異常交班數量或尚未填寫原因的異常紀錄時，必須輸入異常交班理由');
                    return false;
                }
                if (hasDiff && !remark && !abnReason) {
                    Swal.showValidationMessage('實體點交與理論結存不符時，必須填寫原因備註');
                    return false;
                }

                return {
                    receiverEmpId: selectedReceiver.empId,
                    receiverName: selectedReceiver.name,
                    password: pwd,
                    abnormalHandoverReason: abnReason,
                    remark: remark || abnReason
                };
            }
        });

        if (!result.isConfirmed || !result.value) return;

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        Swal.fire({
            title: '接班確認封存中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            const shiftType = normalizeShiftLabel(rec.shift_type);
            const handoverEmpId = String(rec.handover_emp_id || window.currentUser?.empId || '').trim();
            const reasonByInv = {};
            diffs.forEach(d => {
                const k = String(d.row.inv_code || '').trim().toUpperCase();
                reasonByInv[k] = result.value.abnormalHandoverReason;
                abnormalHandoverReasonMap[k] = result.value.abnormalHandoverReason;
            });
            const snapshot = buildSnapshotPayload(reasonByInv);

            await API.post('confirmHandover', {
                id: rec.id,
                shift_type: shiftType,
                handover_emp_id: handoverEmpId,
                receiver_emp_id: result.value.receiverEmpId,
                receiver_password: result.value.password,
                remark: result.value.remark,
                abnormal_handover_reason: result.value.abnormalHandoverReason,
                period_start: periodStart,
                locked_end: lockedEnd,
                snapshot
            });

            if (shiftType === '開門班' && (station === '門診藥局' || station === '住院藥局')) {
                const pickupTime = nowTaipeiStr();
                const openDate = (lockedEnd || periodStart || pickupTime).substring(0, 10);
                await window.recordKeyPickupFromOpenShift?.({
                    station,
                    date: openDate,
                    pickupPharmacist: result.value.receiverName || result.value.receiverEmpId,
                    pickupEmpId: result.value.receiverEmpId,
                    pickupTime
                });
            }

            actualQtyDraftMap = {};
            abnormalHandoverReasonMap = {};
            await window.fetchHandoverHistoryFromDB();
            await Swal.fire({
                icon: 'success',
                title: '已完成接班確認並封存',
                timer: 1400,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('接班確認失敗', err.message || '密碼驗證失敗或封存錯誤', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    };

    window.openHandoverDetailById = function (handoverId) {
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        const startStr = rec ? toTaipeiTimeStr(rec.period_start || rec.created_at) : '';
        const endStr = rec ? toTaipeiTimeStr(rec.locked_end || rec.created_at) : '';
        if (typeof window.openCtrlHistoryInShiftMode === 'function') {
            window.openCtrlHistoryInShiftMode({
                startStr,
                endStr,
                startDate: startStr.substring(0, 10),
                endDate: endStr.substring(0, 10),
                handoverId: rec?.id || ''
            });
            return;
        }
        window.switchTab?.('ctrl-history');
    };

    async function promptVoidHandoverWithPharmacist(defaultReason = '輸入錯誤', titleText = '作廢交接紀錄驗證') {
        const defaultOp = window.currentUser?.empId
            ? { user_id: String(window.currentUser.empId).trim(), name: String(window.currentUser.name || '').trim() }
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
                        <div id="swalVoidOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index:2050;max-height:170px;overflow-y:auto;"></div>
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
                    const kw = String(q || '').trim().toUpperCase();
                    dropEl.innerHTML = '';
                    activeIdx = -1;
                    if (!kw) return;
                    const matches = (window.realUserDB || []).filter(u =>
                        String(u.user_id || '').toUpperCase().includes(kw) ||
                        String(u.name || '').toUpperCase().includes(kw)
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
                const rawInput = String(document.getElementById('swalVoidOpInput')?.value || '').trim();
                if (!selectedVoidUser && rawInput) {
                    const m = rawInput.match(/\(([^)]+)\)$/);
                    const idCandidate = (m ? m[1] : rawInput).trim().toUpperCase();
                    const found = (window.realUserDB || []).find(u =>
                        String(u.user_id || '').trim().toUpperCase() === idCandidate ||
                        String(u.name || '').trim().toUpperCase() === rawInput.toUpperCase()
                    );
                    if (found) selectedVoidUser = { user_id: found.user_id, name: found.name };
                }

                const pwd = String(document.getElementById('swalVoidPwdInput')?.value || '').trim();
                const reason = String(document.getElementById('swalVoidReasonInput')?.value || '').trim();
                if (!selectedVoidUser?.user_id) {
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
            await API.post('login', {
                userId: result.value.operator_id,
                password: result.value.password
            });
            return result.value;
        } catch (err) {
            await Swal.fire('密碼驗證失敗', err.message || '藥師密碼不正確', 'error');
            return null;
        }
    }

    window.voidHandover = async function (id) {
        if (isHandoverActionBusy) return;
        const latestValid = getLatestValidHandover();
        if (!latestValid || String(latestValid.id) !== String(id)) {
            await Swal.fire('無法作廢', '僅最新一筆未作廢的交接紀錄可執行作廢', 'warning');
            return;
        }

        const auth = await promptVoidHandoverWithPharmacist(
            latestValid.check_status === '已完成' ? '需重新交班' : '輸入錯誤',
            latestValid.check_status === '已完成' ? '作廢已完成交接紀錄驗證' : '作廢交接紀錄驗證'
        );
        if (!auth) return;

        isHandoverActionBusy = true;
        updateHandoverListDefaultShift();
        Swal.fire({
            title: '作廢處理中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            await API.post('updateHandoverStatus', {
                id,
                check_status: '已作廢',
                cancel_reason: auth.reason,
                void_reason: auth.reason,
                updated_at: auth.edited_at,
                edited_at: auth.edited_at,
                operator_id: auth.operator_id,
                operator_name: auth.operator_name
            });
            lastVoidOperatorMap[String(id)] = auth.operator_name || window.currentUser?.name || '';
            actualQtyDraftMap = {};
            abnormalHandoverReasonMap = {};
            await window.fetchHandoverHistoryFromDB();
            await Swal.fire({ icon: 'success', title: '已完成作廢', timer: 1200, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        } finally {
            isHandoverActionBusy = false;
            updateHandoverListDefaultShift();
        }
    };

    function getShiftBadgeStyleClass(shiftLabel) {
        const s = normalizeShiftLabel(shiftLabel);
        if (s === '開門班') return 'badge bg-success';
        if (s === '交接班') return 'badge bg-primary';
        if (s === '關門班') return 'badge bg-dark';
        return 'badge bg-secondary';
    }

    function buildHandoverHistoryRowHtml(item, latestValidId) {
        const lockedAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const startAt = toTaipeiTimeStr(item.period_start || item.created_at);
        const endAt = toTaipeiTimeStr(item.locked_end || item.created_at);
        const shiftLabel = normalizeShiftLabel(item.shift_type);
        const shiftBadgeCls = getShiftBadgeStyleClass(shiftLabel);

        const isLatestValidRow = Boolean(latestValidId && String(item.id) === latestValidId);
        const isPending = String(item.check_status || '').trim() === '待核對';
        const isCompleted = String(item.check_status || '').trim() === '已完成';
        const isVoid = String(item.check_status || '').trim() === '已作廢';
        const safeIdJs = escapeJsSingleQuote(item.id);

        const endTimeCellHtml = isLatestValidRow && isPending && !isVoid
            ? `<div class="font-monospace small">${API.escapeHtml(endAt)}</div>
               <div class="d-flex justify-content-center gap-1 mt-1">
                   <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 fw-bold" onclick="promptUpdateHandoverEndTime('${safeIdJs}')">🔄 更新</button>
                   <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 fw-bold" onclick="promptEditHandoverEndTime('${safeIdJs}')">✏️ 改時間</button>
               </div>`
            : `<span class="font-monospace small">${API.escapeHtml(endAt)}</span>`;

        const handoverCellHtml = isPending && !isVoid
            ? `<div class="fw-bold">${API.escapeHtml(item.handover_name || '-')}</div>
               <div class="d-flex flex-wrap justify-content-center gap-1 mt-1">
                   <button type="button" class="btn btn-sm btn-outline-dark py-0 px-2" onclick="replaceRowHandoverFromWithLogin('${safeIdJs}')">改為登入者</button>
                   <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="replaceRowHandoverFromWithOther('${safeIdJs}')">換其他人</button>
               </div>`
            : `<span>${API.escapeHtml(item.handover_name || '-')}</span>`;

        const receiverCellHtml = isPending && !isVoid
            ? `<div class="fw-bold">${API.escapeHtml(item.receiver_name || '-')}</div>
               <div class="d-flex flex-wrap justify-content-center gap-1 mt-1">
                   <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="replaceRowHandoverToWithOther('${safeIdJs}')">換其他人</button>
                   <button type="button" class="btn btn-sm btn-success py-0 px-2 fw-bold" onclick="promptCompleteHandoverReceiver('${safeIdJs}')">✅ 接班</button>
               </div>`
            : `<span>${API.escapeHtml(item.receiver_name || '-')}</span>`;

        const abnormalHandoverReasonText = !isVoid ? (extractAbnormalHandoverReason(item) || '-') : '-';
        const voidReasonText = isVoid ? (item.void_reason || item.cancel_reason || item.remark || '-') : '-';
        const updatedAtText = (item.updated_at || item.edited_at || item.completed_at)
            ? toTaipeiTimeStr(item.updated_at || item.edited_at || item.completed_at)
            : lockedAt;
        const updatedByText = (isVoid ? lastVoidOperatorMap[String(item.id)] : '')
            || item.updated_by_name
            || item.void_by_name
            || item.operator_name
            || (isCompleted ? item.receiver_name : item.handover_name)
            || '-';

        const badgeCls = isCompleted ? 'bg-success' : (isVoid ? 'bg-secondary' : 'bg-warning text-dark');

        let actionButtonsHtml = `<button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="openHandoverDetailById('${safeIdJs}')">詳細</button>`;
        if (shiftLabel === '關門班' && isCompleted && !isVoid) {
            const closeDate = (endAt || startAt || nowTaipeiStr()).substring(0, 10);
            actionButtonsHtml += `<button type="button" class="btn btn-sm btn-outline-dark me-1" onclick="openCtrlPrintReportByDate('${escapeJsSingleQuote(closeDate)}')">列印報表</button>`;
        }
        if (isLatestValidRow && !isVoid) {
            actionButtonsHtml += `<button type="button" class="btn btn-sm btn-outline-danger" onclick="voidHandover('${safeIdJs}')">作廢</button>`;
        }

        return `
            <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace small">${API.escapeHtml(lockedAt)}</td>
                <td class="font-monospace small">${API.escapeHtml(startAt)}</td>
                <td>${endTimeCellHtml}</td>
                <td><span class="${shiftBadgeCls}">${API.escapeHtml(shiftLabel)}</span></td>
                <td>${handoverCellHtml}</td>
                <td>${receiverCellHtml}</td>
                <td class="text-start small">${API.escapeHtml(item.remark || '-')}</td>
                <td class="text-start small ${abnormalHandoverReasonText !== '-' ? 'text-danger fw-bold' : 'text-muted'}">${API.escapeHtml(abnormalHandoverReasonText)}</td>
                <td class="text-start small text-danger">${API.escapeHtml(voidReasonText)}</td>
                <td class="font-monospace small">${API.escapeHtml(updatedAtText)}</td>
                <td class="small">${API.escapeHtml(updatedByText)}</td>
                <td><span class="badge ${badgeCls}">${API.escapeHtml(item.check_status)}</span></td>
                <td>${actionButtonsHtml}</td>
            </tr>
        `;
    }

    function ensureHandoverHistoryFilterDefaults() {
        const sEl = document.getElementById('hoHistStartDate');
        const eEl = document.getElementById('hoHistEndDate');
        const stEl = document.getElementById('hoHistStatusFilter');
        if (sEl && !sEl.value) sEl.value = getTaipeiDateStrByOffset(1);
        if (eEl && !eEl.value) eEl.value = getTaipeiDateStrByOffset(0);
        if (stEl && !stEl.value) stEl.value = '非已作廢';
    }

    function renderHandoverHistory() {
        const tbody = document.getElementById('handoverHistTableBody');
        if (!tbody) return;

        ensureHandoverHistoryFilterDefaults();
        const startDate = String(document.getElementById('hoHistStartDate')?.value || '').trim();
        const endDate = String(document.getElementById('hoHistEndDate')?.value || '').trim();
        const statusFilter = String(document.getElementById('hoHistStatusFilter')?.value || '非已作廢').trim();

        if (!Array.isArray(window.handoverList) || !window.handoverList.length) {
            tbody.innerHTML = '<tr><td colspan="13" class="text-muted py-4">尚無交接紀錄</td></tr>';
            return;
        }

        const filtered = window.handoverList.filter(item => {
            if (!item) return false;
            const st = String(item.check_status || '').trim();
            if (statusFilter === '非已作廢' && st === '已作廢') return false;
            if (statusFilter === '已作廢' && st !== '已作廢') return false;
            if (statusFilter === '待核對' && st !== '待核對') return false;
            if (statusFilter === '已完成' && st !== '已完成') return false;

            const dateStr = toTaipeiTimeStr(item.locked_end || item.period_start || item.created_at || '').substring(0, 10);
            if (startDate && dateStr && dateStr < startDate) return false;
            if (endDate && dateStr && dateStr > endDate) return false;
            return true;
        });

        if (!filtered.length) {
            tbody.innerHTML = '<tr><td colspan="13" class="text-muted py-4">此篩選條件下尚無交接紀錄</td></tr>';
            return;
        }

        const sortedAsc = [...filtered].sort((a, b) => {
            const ta = toTaipeiTimeStr(a.locked_end || a.created_at || '');
            const tb = toTaipeiTimeStr(b.locked_end || b.created_at || '');
            if (ta !== tb) return ta.localeCompare(tb);
            return String(a.id || '').localeCompare(String(b.id || ''));
        });

        const latestValid = getLatestValidHandover();
        const latestValidId = latestValid ? String(latestValid.id) : '';

        const dateGroups = new Map();
        sortedAsc.forEach(item => {
            const dKey = toTaipeiTimeStr(item.locked_end || item.period_start || item.created_at || '').substring(0, 10) || '未指定日期';
            if (!dateGroups.has(dKey)) dateGroups.set(dKey, []);
            dateGroups.get(dKey).push(item);
        });

        const isMultiDay = dateGroups.size > 1 || (startDate && endDate && startDate !== endDate);
        let html = '';

        dateGroups.forEach((items, dKey) => {
            if (isMultiDay) {
                html += `
                    <tr class="table-secondary">
                        <td colspan="13" class="text-start fw-bold py-1 px-3">
                            📅 日期：${API.escapeHtml(dKey)}（共 ${items.length} 筆，依時間序遞增）
                        </td>
                    </tr>
                `;
            }
            html += items.map(item => buildHandoverHistoryRowHtml(item, latestValidId)).join('');
        });

        tbody.innerHTML = html;
    }

    window.fetchHandoverHistoryFromDB = async function () {
        const station = getCurrentStationName();
        if (!station) return;
        ensureHandoverHistoryFilterDefaults();
        try {
            window.handoverList = await API.get('getHandovers', { station });
            updateHandoverListDefaultShift();
            updateHandoverLockAndOptions();
            window.syncKeyHandoverWithHandoverList?.(station, window.handoverList);
            renderHandoverHistory();
            await window.refreshHandoverReviewBanner?.();
            await Promise.all([
                window.loadTodayCtrlList?.(),
                window.loadTodayCtrlRetList?.()
            ]);
        } catch (err) {
            console.warn('交接班載入失敗:', err);
        }
    };

    window.initCtrlHandoverSection = async function () {
        if (!window.currentUser) return;
        ensureHandoverHistoryFilterDefaults();
        const station = getCurrentStationName();
        const listBadge = document.getElementById('handoverHistStationBadge');
        if (listBadge) listBadge.innerText = station ? `📍 ${station}` : '';
        await window.fetchHandoverHistoryFromDB();
    };

    function bindEvents() {
        const createBtn = document.getElementById('createHandoverFromListBtn');
        if (createBtn && createBtn.dataset.bound !== '1') {
            createBtn.dataset.bound = '1';
            createBtn.addEventListener('click', createHandoverFromList);
        }

        ['hoHistStartDate', 'hoHistEndDate', 'hoHistStatusFilter'].forEach(id => {
            const el = document.getElementById(id);
            if (el && el.dataset.bound !== '1') {
                el.dataset.bound = '1';
                el.addEventListener('change', () => renderHandoverHistory());
            }
        });

        const defRangeBtn = document.getElementById('hoHistDefaultRangeBtn');
        if (defRangeBtn && defRangeBtn.dataset.bound !== '1') {
            defRangeBtn.dataset.bound = '1';
            defRangeBtn.addEventListener('click', () => {
                const sEl = document.getElementById('hoHistStartDate');
                const eEl = document.getElementById('hoHistEndDate');
                const stEl = document.getElementById('hoHistStatusFilter');
                if (sEl) sEl.value = getTaipeiDateStrByOffset(1);
                if (eEl) eEl.value = getTaipeiDateStrByOffset(0);
                if (stEl) stEl.value = '非已作廢';
                renderHandoverHistory();
            });
        }

        const refreshHistBtn = document.getElementById('hoHistRefreshBtn');
        if (refreshHistBtn && refreshHistBtn.dataset.bound !== '1') {
            refreshHistBtn.dataset.bound = '1';
            refreshHistBtn.addEventListener('click', () => window.fetchHandoverHistoryFromDB());
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindEvents();
    });
})();
