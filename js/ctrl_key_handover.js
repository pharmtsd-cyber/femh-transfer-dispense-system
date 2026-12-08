// js/ctrl_key_handover.js
window.keyHandoverOpdList = [];
window.keyHandoverIpdList = [];

const KEY_TARGET_STATIONS = ['門診藥局', '住院藥局'];

function isEmergencyStation(stationName) {
    return (stationName || '').trim() === '急診藥局';
}

function getCurrentKeyStation() {
    return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
}

function getTaipeiNowStr() {
    if (typeof nowTaipeiStr === 'function') return nowTaipeiStr();
    return new Date(Date.now() + 8 * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19);
}

function getTaipeiDateStr() {
    return getTaipeiNowStr().substring(0, 10);
}

function normalizeTaipeiTime(raw) {
    if (!raw) return '';
    if (typeof toTaipeiTimeStr === 'function') return toTaipeiTimeStr(raw);
    const str = String(raw).trim();
    const m = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : str;
}

function classifyShift(rawShift) {
    const s = (rawShift || '').trim();
    if (s === '開門班' || s === '開台交接') return 'OPEN';
    if (s === '關門班' || s === '當日結算交接') return 'CLOSE';
    if (s === '交接班' || s === '換班交接') return 'MID';
    return '';
}

function getStorageKeyForStation(station) {
    return `femh_key_handover_records_${station}`;
}

function loadStationKeyRecords(station) {
    try {
        const raw = localStorage.getItem(getStorageKeyForStation(station));
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
    } catch (_) {
        return [];
    }
}

function saveStationKeyRecords(station, arr) {
    try {
        localStorage.setItem(getStorageKeyForStation(station), JSON.stringify(arr || []));
    } catch (_) {
        // ignore storage quota errors
    }
}

function getShiftPharmacist(rec) {
    if (!rec) return '';
    return (rec.receiver_name || rec.handover_name || rec.handover_emp_id || '').trim();
}

function getShiftTime(rec) {
    if (!rec) return '';
    return normalizeTaipeiTime(rec.completed_at || rec.locked_end || rec.updated_at || rec.created_at || '');
}

/**
 * 依每日有效（非作廢）交接紀錄同步門診藥局／住院藥局鑰匙交接資料
 * 每日最多一次開門班與一次關門班；若作廢則對應欄位清空或退回同日有效紀錄
 */
window.syncKeyHandoverWithHandoverList = function(stationOverride, handoverListOverride) {
    const sourceStation = (stationOverride || getCurrentKeyStation() || '').trim();
    const list = Array.isArray(handoverListOverride) ? handoverListOverride : (window.handoverList || []);

    const stationsToSync = KEY_TARGET_STATIONS.includes(sourceStation)
        ? [sourceStation]
        : KEY_TARGET_STATIONS;

    stationsToSync.forEach(targetStation => {
        const existingArr = loadStationKeyRecords(targetStation);
        const byDate = new Map();
        existingArr.forEach(item => {
            if (item && item.date) byDate.set(item.date, { ...item });
        });

        // 僅針對屬於 targetStation 的紀錄（若來源為 targetStation 則直接套用該清單）
        const stationHandovers = list.filter(ho => {
            const st = (ho.station || sourceStation || '').trim();
            return st === targetStation;
        });

        // 依日期彙整每日最新的有效「開門班」與「關門班」（排除已作廢）
        const openByDate = new Map();
        const closeByDate = new Map();

        const sortedAsc = [...stationHandovers].sort((a, b) => getShiftTime(a).localeCompare(getShiftTime(b)));
        sortedAsc.forEach(ho => {
            if (ho.check_status === '已作廢') return;
            const kind = classifyShift(ho.shift_type);
            const effTime = getShiftTime(ho);
            const dateKey = (effTime || getTaipeiDateStr()).substring(0, 10);

            if (ho.check_status === '已完成') {
                if (kind === 'OPEN') {
                    openByDate.set(dateKey, {
                        pharmacist: getShiftPharmacist(ho),
                        time: effTime
                    });
                } else if (kind === 'CLOSE') {
                    closeByDate.set(dateKey, {
                        pharmacist: getShiftPharmacist(ho),
                        time: effTime
                    });
                }
            }
        });

        const allDates = new Set([
            ...byDate.keys(),
            ...openByDate.keys(),
            ...closeByDate.keys(),
            getTaipeiDateStr()
        ]);

        allDates.forEach(dateStr => {
            const prev = byDate.get(dateStr) || {
                id: `KH_${targetStation}_${dateStr}`,
                date: dateStr,
                station: targetStation,
                open_pharmacist: '',
                open_time: '',
                close_pharmacist: '',
                close_time: '',
                custodian_pharmacist: '',
                custodian_emp_id: '',
                custodian_time: '',
                custodian_done: false
            };

            const openRec = openByDate.get(dateStr);
            const closeRec = closeByDate.get(dateStr);

            prev.open_pharmacist = openRec ? openRec.pharmacist : '';
            prev.open_time = openRec ? openRec.time : '';
            prev.close_pharmacist = closeRec ? closeRec.pharmacist : '';
            prev.close_time = closeRec ? closeRec.time : '';

            byDate.set(dateStr, prev);
        });

        const merged = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
        saveStationKeyRecords(targetStation, merged);

        if (targetStation === '門診藥局') window.keyHandoverOpdList = merged;
        if (targetStation === '住院藥局') window.keyHandoverIpdList = merged;
    });

    window.keyHandoverOpdList = loadStationKeyRecords('門診藥局');
    window.keyHandoverIpdList = loadStationKeyRecords('住院藥局');

    const activeStation = getCurrentKeyStation();
    window.evaluateKeyLockForStation?.(activeStation);
    renderKeyHandoverSections();
};

/**
 * 判斷指定站別（門診藥局／住院藥局）是否因已完成保管鑰匙且尚未完成開門班而鎖定調劑／退藥
 */
window.evaluateKeyLockForStation = function(stationOverride) {
    const station = (stationOverride || getCurrentKeyStation() || '').trim();
    if (!KEY_TARGET_STATIONS.includes(station)) {
        window.keyCustodyLocked = false;
        return false;
    }

    const list = loadStationKeyRecords(station);
    const latestCustody = list.find(r => r && r.custodian_done);
    if (!latestCustody) {
        window.keyCustodyLocked = false;
        return false;
    }

    const hasOpenAfterCustody = list.some(r => {
        if (!r || !r.open_pharmacist || !r.open_time) return false;
        if (!latestCustody.custodian_time) return true;
        return r.open_time >= latestCustody.custodian_time;
    });

    window.keyCustodyLocked = !hasOpenAfterCustody;
    return window.keyCustodyLocked;
};

async function promptKeyCustodianPharmacist(titleText) {
    let selectedUser = window.currentUser?.empId
        ? { user_id: window.currentUser.empId, name: window.currentUser.name || '' }
        : null;

    const ask = await Swal.fire({
        title: titleText,
        html: `
            <div class="text-start small">
                <label class="form-label fw-bold mb-1">保管鑰匙藥師</label>
                <div class="position-relative mb-2">
                    <input type="text" id="swalKeyOpInput" class="form-control form-control-sm" autocomplete="off"
                        value="${selectedUser ? API.escapeHtml(`${selectedUser.name} (${selectedUser.user_id})`) : ''}"
                        placeholder="輸入員編或姓名...">
                    <div id="swalKeyOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index: 2050; max-height: 160px; overflow-y: auto;"></div>
                </div>
                <div class="text-primary fw-bold mb-2" id="swalKeyOpSelected">
                    ${selectedUser ? `已選：${API.escapeHtml(selectedUser.name)} (${API.escapeHtml(selectedUser.user_id)})` : '尚未選擇藥師'}
                </div>
                <label for="swalKeyPwdInput" class="form-label fw-bold mb-1">藥師密碼</label>
                <input type="password" id="swalKeyPwdInput" class="form-control form-control-sm" placeholder="請輸入登入密碼">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '確認',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545',
        didOpen: () => {
            const inputEl = document.getElementById('swalKeyOpInput');
            const dropEl = document.getElementById('swalKeyOpDropdown');
            const selEl = document.getElementById('swalKeyOpSelected');
            if (!inputEl || !dropEl) return;

            inputEl.addEventListener('input', (e) => {
                const kw = (e.target.value || '').trim().toUpperCase();
                selectedUser = null;
                if (selEl) selEl.textContent = '請選擇藥師';
                dropEl.innerHTML = '';
                if (!kw) return;

                const matches = (window.realUserDB || []).filter(u =>
                    (u.user_id || '').toUpperCase().includes(kw) ||
                    (u.name || '').toUpperCase().includes(kw)
                ).slice(0, 12);

                matches.forEach(u => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'list-group-item list-group-item-action small py-1';
                    btn.textContent = `${u.name} (${u.user_id})`;
                    btn.addEventListener('click', () => {
                        selectedUser = { user_id: u.user_id, name: u.name };
                        inputEl.value = `${u.name} (${u.user_id})`;
                        if (selEl) selEl.textContent = `已選：${u.name} (${u.user_id})`;
                        dropEl.innerHTML = '';
                        document.getElementById('swalKeyPwdInput')?.focus();
                    });
                    dropEl.appendChild(btn);
                });
            });
        },
        preConfirm: () => {
            const rawInput = (document.getElementById('swalKeyOpInput')?.value || '').trim();
            if (!selectedUser && rawInput) {
                const m = rawInput.match(/\(([^)]+)\)$/);
                const idCandidate = (m ? m[1] : rawInput).trim().toUpperCase();
                const found = (window.realUserDB || []).find(
                    u => (u.user_id || '').trim().toUpperCase() === idCandidate ||
                         (u.name || '').trim().toUpperCase() === rawInput.toUpperCase()
                );
                if (found) selectedUser = { user_id: found.user_id, name: found.name };
            }

            const pwd = (document.getElementById('swalKeyPwdInput')?.value || '').trim();
            if (!selectedUser || !selectedUser.user_id) {
                Swal.showValidationMessage('請選擇保管鑰匙藥師');
                return false;
            }
            if (!pwd) {
                Swal.showValidationMessage('請輸入藥師密碼');
                return false;
            }
            return {
                empId: selectedUser.user_id,
                name: selectedUser.name,
                password: pwd
            };
        }
    });

    if (!ask.isConfirmed || !ask.value) return null;

    try {
        await API.post("login", {
            userId: ask.value.empId,
            password: ask.value.password
        });
        return ask.value;
    } catch (err) {
        await Swal.fire('密碼驗證失敗', err.message || '密碼不正確', 'error');
        return null;
    }
}

window.handleKeyCustodyAction = async function(targetStation, recordId, isUpdate = false) {
    if (!isEmergencyStation(getCurrentKeyStation())) {
        await Swal.fire('權限不足', '僅急診藥局可執行管藥鑰匙交接', 'warning');
        return;
    }
    if (!KEY_TARGET_STATIONS.includes(targetStation)) return;

    const list = loadStationKeyRecords(targetStation);
    const idx = list.findIndex(r => String(r.id) === String(recordId));
    if (idx < 0) return;

    const isLatest = idx === 0;
    if (isUpdate && !isLatest) {
        await Swal.fire('無法更新', '僅最新一筆資料可更新保管藥師與時間', 'warning');
        return;
    }

    const verified = await promptKeyCustodianPharmacist(
        isUpdate ? `更新保管藥師與時間（${targetStation}）` : `交接鑰匙（${targetStation}）`
    );
    if (!verified) return;

    const nowTp = getTaipeiNowStr();
    list[idx] = {
        ...list[idx],
        custodian_pharmacist: verified.name,
        custodian_emp_id: verified.empId,
        custodian_time: nowTp,
        custodian_done: true,
        updated_at: nowTp,
        updated_by: verified.name
    };

    saveStationKeyRecords(targetStation, list);
    if (targetStation === '門診藥局') window.keyHandoverOpdList = list;
    if (targetStation === '住院藥局') window.keyHandoverIpdList = list;

    renderKeyHandoverSections();
    window.syncCtrlWorkLockUI?.();

    await Swal.fire({
        icon: 'success',
        title: isUpdate ? '已更新保管藥師與時間' : '已完成交接鑰匙',
        html: `單位：<strong>${API.escapeHtml(targetStation)}</strong><br>保管藥師：<strong>${API.escapeHtml(verified.name)}</strong><br>時間：<strong>${API.escapeHtml(nowTp)}</strong>`,
        timer: 1500,
        showConfirmButton: false
    });
};

function buildStationRowsHtml(stationName, rows, startDate, endDate) {
    const filtered = (rows || []).filter(r => {
        if (!r || !r.date) return false;
        if (startDate && r.date < startDate) return false;
        if (endDate && r.date > endDate) return false;
        return true;
    });

    if (!filtered.length) {
        return '<tr><td colspan="9" class="text-muted py-3">查無交接鑰匙紀錄</td></tr>';
    }

    return filtered.map((row) => {
        const isLatestOverall = Boolean(rows[0] && String(rows[0].id) === String(row.id));
        const hasOpenAfterCustody = Boolean(
            row.open_pharmacist &&
            row.open_time &&
            (!row.custodian_time || row.open_time >= row.custodian_time)
        );

        let statusBadge = '<span class="badge bg-warning text-dark">待保管</span>';
        if (row.custodian_done && !hasOpenAfterCustody) {
            statusBadge = '<span class="badge bg-danger">已保管（調劑／退藥已鎖定）</span>';
        } else if (hasOpenAfterCustody) {
            statusBadge = '<span class="badge bg-success">已開門啟用</span>';
        }

        let actionBtn = '';
        if (!row.custodian_done) {
            actionBtn = `<button type="button" class="btn btn-sm btn-danger fw-bold" onclick="handleKeyCustodyAction('${API.escapeHtml(stationName)}', '${API.escapeHtml(row.id)}', false)">交接鑰匙</button>`;
        } else if (isLatestOverall) {
            actionBtn = `<button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="handleKeyCustodyAction('${API.escapeHtml(stationName)}', '${API.escapeHtml(row.id)}', true)">更新保管藥師與時間</button>`;
        } else {
            actionBtn = '<span class="text-muted small">-</span>';
        }

        return `
            <tr>
                <td class="font-monospace small">${API.escapeHtml(row.date)}</td>
                <td>${API.escapeHtml(row.open_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.open_time || '-')}</td>
                <td>${API.escapeHtml(row.close_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.close_time || '-')}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(row.custodian_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.custodian_time || '-')}</td>
                <td>${statusBadge}</td>
                <td>${actionBtn}</td>
            </tr>
        `;
    }).join('');
}

function renderKeyHandoverSections() {
    const station = getCurrentKeyStation();
    const badge = document.getElementById('keyHandoverStationBadge');
    if (badge) badge.innerText = station ? `📍 ${station}` : '';

    const startDate = document.getElementById('keyHandoverStartDate')?.value || getTaipeiDateStr();
    const endDate = document.getElementById('keyHandoverEndDate')?.value || getTaipeiDateStr();

    const opdBody = document.getElementById('keyHandoverOpdBody');
    const ipdBody = document.getElementById('keyHandoverIpdBody');

    if (opdBody) {
        opdBody.innerHTML = buildStationRowsHtml('門診藥局', window.keyHandoverOpdList || [], startDate, endDate);
    }
    if (ipdBody) {
        ipdBody.innerHTML = buildStationRowsHtml('住院藥局', window.keyHandoverIpdList || [], startDate, endDate);
    }
}

function bindKeyHandoverFilterEvents() {
    const searchBtn = document.getElementById('searchKeyHandoverBtn');
    if (searchBtn && searchBtn.dataset.bound !== '1') {
        searchBtn.dataset.bound = '1';
        searchBtn.addEventListener('click', renderKeyHandoverSections);
    }

    const todayBtn = document.getElementById('resetKeyHandoverTodayBtn');
    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', () => {
            const today = getTaipeiDateStr();
            const sEl = document.getElementById('keyHandoverStartDate');
            const eEl = document.getElementById('keyHandoverEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            renderKeyHandoverSections();
        });
    }
}

window.initCtrlKeyHandoverSection = function() {
    bindKeyHandoverFilterEvents();

    const today = getTaipeiDateStr();
    const sEl = document.getElementById('keyHandoverStartDate');
    const eEl = document.getElementById('keyHandoverEndDate');
    if (sEl && !sEl.value) sEl.value = today;
    if (eEl && !eEl.value) eEl.value = today;

    window.syncKeyHandoverWithHandoverList?.(getCurrentKeyStation(), window.handoverList || []);
    renderKeyHandoverSections();
};
