// js/ctrl_key_handover.js
window.keyHandoverOpdList = [];
window.keyHandoverIpdList = [];
window.selectedKeyIds = new Set();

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

function buildStationKeyRowsFromHandovers(station, existingArr, handoverList) {
    const byDate = new Map();
    (existingArr || []).forEach(item => {
        if (item && item.date) byDate.set(item.date, { ...item });
    });

    const openByDate = new Map();
    const closeByDate = new Map();

    const sortedAsc = [...(handoverList || [])].sort((a, b) => getShiftTime(a).localeCompare(getShiftTime(b)));
    sortedAsc.forEach(ho => {
        if (!ho || ho.check_status === '已作廢') return;
        const kind = classifyShift(ho.shift_type);
        const effTime = getShiftTime(ho);
        const dateKey = (effTime || getTaipeiDateStr()).substring(0, 10);

        // 每日最多一次開門班與一次關門班（取最新一筆有效已完成紀錄）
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
            id: `KH_${station}_${dateStr}`,
            date: dateStr,
            station,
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

    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * 同步門診藥局／住院藥局鑰匙交接資料（支援傳入單站或急診一次抓取門診＋住院）
 */
window.syncKeyHandoverWithHandoverList = async function(stationOverride, handoverListOverride) {
    const currentStation = getCurrentKeyStation();
    const sourceStation = (stationOverride || currentStation || '').trim();
    const list = Array.isArray(handoverListOverride) ? handoverListOverride : null;

    if (KEY_TARGET_STATIONS.includes(sourceStation)) {
        const targetList = list || window.handoverList || [];
        const existing = loadStationKeyRecords(sourceStation);
        const merged = buildStationKeyRowsFromHandovers(sourceStation, existing, targetList);
        saveStationKeyRecords(sourceStation, merged);
        if (sourceStation === '門診藥局') window.keyHandoverOpdList = merged;
        if (sourceStation === '住院藥局') window.keyHandoverIpdList = merged;
    } else if (isEmergencyStation(currentStation) && typeof API !== 'undefined') {
        try {
            const [opdHandovers, ipdHandovers] = await Promise.all([
                API.get("getHandovers", { station: "門診藥局" }).catch(() => []),
                API.get("getHandovers", { station: "住院藥局" }).catch(() => [])
            ]);

            const opdMerged = buildStationKeyRowsFromHandovers('門診藥局', loadStationKeyRecords('門診藥局'), opdHandovers || []);
            const ipdMerged = buildStationKeyRowsFromHandovers('住院藥局', loadStationKeyRecords('住院藥局'), ipdHandovers || []);

            saveStationKeyRecords('門診藥局', opdMerged);
            saveStationKeyRecords('住院藥局', ipdMerged);
            window.keyHandoverOpdList = opdMerged;
            window.keyHandoverIpdList = ipdMerged;
        } catch (_) {
            window.keyHandoverOpdList = loadStationKeyRecords('門診藥局');
            window.keyHandoverIpdList = loadStationKeyRecords('住院藥局');
        }
    } else {
        window.keyHandoverOpdList = loadStationKeyRecords('門診藥局');
        window.keyHandoverIpdList = loadStationKeyRecords('住院藥局');
    }

    window.evaluateKeyLockForStation?.(currentStation);
    renderKeyHandoverSections();
};

/**
 * 僅門診藥局與住院藥局會在完成保管鑰匙且尚未完成後續開門班時鎖定調劑／退藥
 * 急診藥局與調配藥局不鎖定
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

    const row = list[idx];
    if (!isUpdate && !row.close_time) {
        await Swal.fire('尚未有關門班時間', '必須先完成關門班並產生關門班時間，才可點選交接鑰匙', 'warning');
        return;
    }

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

    window.selectedKeyIds.delete(`${targetStation}::${recordId}`);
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

async function handleBatchKeyCustody() {
    if (!isEmergencyStation(getCurrentKeyStation())) {
        await Swal.fire('權限不足', '僅急診藥局可執行批次交接鑰匙', 'warning');
        return;
    }

    const selectedPairs = Array.from(window.selectedKeyIds || []);
    if (!selectedPairs.length) {
        await Swal.fire('尚未勾選', '請先勾選具備關門班時間且尚未保管鑰匙的項目', 'info');
        return;
    }

    const eligibleTargets = [];
    selectedPairs.forEach(key => {
        const [st, recId] = key.split('::');
        if (!KEY_TARGET_STATIONS.includes(st)) return;
        const list = loadStationKeyRecords(st);
        const rec = list.find(r => String(r.id) === String(recId));
        if (rec && rec.close_time && !rec.custodian_done) {
            eligibleTargets.push({ station: st, id: rec.id, date: rec.date });
        }
    });

    if (!eligibleTargets.length) {
        await Swal.fire('無可批次交接項目', '所勾選項目需具備「關門班時間」且尚未完成保管鑰匙', 'warning');
        return;
    }

    const verified = await promptKeyCustodianPharmacist(`批次交接鑰匙（共 ${eligibleTargets.length} 筆）`);
    if (!verified) return;

    const nowTp = getTaipeiNowStr();
    KEY_TARGET_STATIONS.forEach(st => {
        const list = loadStationKeyRecords(st);
        let changed = false;
        const nextList = list.map(r => {
            const match = eligibleTargets.find(t => t.station === st && String(t.id) === String(r.id));
            if (match) {
                changed = true;
                window.selectedKeyIds.delete(`${st}::${r.id}`);
                return {
                    ...r,
                    custodian_pharmacist: verified.name,
                    custodian_emp_id: verified.empId,
                    custodian_time: nowTp,
                    custodian_done: true,
                    updated_at: nowTp,
                    updated_by: verified.name
                };
            }
            return r;
        });
        if (changed) {
            saveStationKeyRecords(st, nextList);
            if (st === '門診藥局') window.keyHandoverOpdList = nextList;
            if (st === '住院藥局') window.keyHandoverIpdList = nextList;
        }
    });

    renderKeyHandoverSections();
    window.syncCtrlWorkLockUI?.();

    await Swal.fire({
        icon: 'success',
        title: `已完成 ${eligibleTargets.length} 筆批次交接鑰匙`,
        html: `保管藥師：<strong>${API.escapeHtml(verified.name)}</strong><br>時間：<strong>${API.escapeHtml(nowTp)}</strong>`,
        timer: 1600,
        showConfirmButton: false
    });
}

window.toggleKeyRowSelection = function(stationName, recordId, checked) {
    const key = `${stationName}::${recordId}`;
    if (checked) window.selectedKeyIds.add(key);
    else window.selectedKeyIds.delete(key);
};

function buildStationRowsHtml(stationName, rows, startDate, endDate) {
    const filtered = (rows || []).filter(r => {
        if (!r || !r.date) return false;
        if (startDate && r.date < startDate) return false;
        if (endDate && r.date > endDate) return false;
        return true;
    });

    if (!filtered.length) {
        return '<tr><td colspan="10" class="text-muted py-3">查無交接鑰匙紀錄</td></tr>';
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

        const canTakeKey = Boolean(row.close_time) && !row.custodian_done;
        const pairKey = `${stationName}::${row.id}`;
        const isChecked = window.selectedKeyIds.has(pairKey);

        const checkboxHtml = canTakeKey
            ? `<input type="checkbox" class="form-check-input key-row-check" data-station="${API.escapeHtml(stationName)}" ${isChecked ? 'checked' : ''} onchange="toggleKeyRowSelection('${API.escapeHtml(stationName)}', '${API.escapeHtml(row.id)}', this.checked)">`
            : `<input type="checkbox" class="form-check-input" disabled>`;

        let actionBtn = '';
        if (!row.custodian_done) {
            if (row.close_time) {
                actionBtn = `<button type="button" class="btn btn-sm btn-danger fw-bold" onclick="handleKeyCustodyAction('${API.escapeHtml(stationName)}', '${API.escapeHtml(row.id)}', false)">交接鑰匙</button>`;
            } else {
                actionBtn = `<button type="button" class="btn btn-sm btn-secondary fw-bold" disabled title="需先有關門班時間">待關門班</button>`;
            }
        } else if (isLatestOverall) {
            actionBtn = `<button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="handleKeyCustodyAction('${API.escapeHtml(stationName)}', '${API.escapeHtml(row.id)}', true)">更新保管藥師與時間</button>`;
        } else {
            actionBtn = '<span class="text-muted small">-</span>';
        }

        return `
            <tr>
                <td>${checkboxHtml}</td>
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
        searchBtn.addEventListener('click', () => window.syncKeyHandoverWithHandoverList(null, null));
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

    const batchBtn = document.getElementById('batchKeyCustodyBtn');
    if (batchBtn && batchBtn.dataset.bound !== '1') {
        batchBtn.dataset.bound = '1';
        batchBtn.addEventListener('click', handleBatchKeyCustody);
    }

    document.querySelectorAll('.key-select-all').forEach(chk => {
        if (chk.dataset.bound !== '1') {
            chk.dataset.bound = '1';
            chk.addEventListener('change', (e) => {
                const st = e.currentTarget.dataset.station;
                const checked = e.currentTarget.checked;
                document.querySelectorAll(`.key-row-check[data-station="${st}"]:not(:disabled)`).forEach(rowChk => {
                    rowChk.checked = checked;
                    rowChk.dispatchEvent(new Event('change'));
                });
            });
        }
    });
}

window.initCtrlKeyHandoverSection = async function() {
    bindKeyHandoverFilterEvents();

    const today = getTaipeiDateStr();
    const sEl = document.getElementById('keyHandoverStartDate');
    const eEl = document.getElementById('keyHandoverEndDate');
    if (sEl && !sEl.value) sEl.value = today;
    if (eEl && !eEl.value) eEl.value = today;

    await window.syncKeyHandoverWithHandoverList?.(getCurrentKeyStation(), null);
};
